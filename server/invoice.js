import { randomUUID } from 'node:crypto';
import { ReadableStream } from 'node:stream/web';
import Anthropic from '@anthropic-ai/sdk';
import { FormData, Headers, Request, Response, fetch } from 'undici';
import { T, getPool, insertMany, sql, withTx } from './db.js';
import { httpError } from './repo.js';

/**
 * Faturalar: yapay zeka ile okuma (fotoğraf / PDF), arşiv (dosya veritabanında) ve mal girişi.
 * e-Fatura (UBL-XML) tarayıcıda çözülür; buraya yalnızca onaylanmış satırlar gelir.
 */

// Node 16'da global fetch yok: SDK'ya undici'nin fetch'i verilir, web akış sınıfları globale eklenir.
for (const [k, v] of Object.entries({ Headers, Request, Response, FormData, ReadableStream })) if (!globalThis[k]) globalThis[k] = v;

const MODEL = 'claude-opus-5-5';
const ID = sql.NVarChar(64);
const DEC = sql.Decimal(19, 6);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const isoDate = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ?? null);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toDate = (s) => {
  if (!DATE_RE.test(s ?? '')) throw httpError(400, `Geçersiz tarih: ${s}`);
  return new Date(`${s}T00:00:00Z`);
};
const str = (v, max) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, max));

export const MIME = { pdf: 'application/pdf', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', xml: 'application/xml' };
const AI_MIME = new Set([MIME.pdf, MIME.jpeg, MIME.png, MIME.webp, MIME.gif]);
const MAX_FILE = 15 * 1024 * 1024;

// ---------------------------------------------------------------- yapay zeka
let client = null;
/**
 * Anahtar yalnızca .env'deki ANTHROPIC_API_KEY'den alınır; yoksa özellik kapalıdır.
 * (Ortamda başka bir Anthropic kimliği olsa bile kullanılmaz: authToken bilerek boş verilir.)
 */
export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY;
function getClient() {
  if (!aiEnabled()) throw httpError(503, 'Fatura okuma için yapay zeka anahtarı tanımlı değil (.env içinde ANTHROPIC_API_KEY). e-Fatura XML dosyaları anahtarsız okunur.');
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, authToken: null, fetch, timeout: 180000, maxRetries: 2 });
  return client;
}

const nullable = (type) => ({ type: [type, 'null'] });
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['invoiceNo', 'date', 'supplierName', 'supplierTaxId', 'currency', 'lines', 'subtotal', 'vatTotal', 'total', 'warnings'],
  properties: {
    invoiceNo: { ...nullable('string'), description: 'Fatura / irsaliye numarası' },
    date: { ...nullable('string'), description: 'Fatura tarihi, YYYY-MM-DD' },
    supplierName: { ...nullable('string'), description: 'Satıcı firma adı (faturayı kesen)' },
    supplierTaxId: { ...nullable('string'), description: 'Satıcının vergi numarası veya TCKN' },
    currency: { ...nullable('string'), description: 'Para birimi kodu, ör. TRY' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'quantity', 'unit', 'unitPrice', 'discount', 'vatPct', 'lineTotal'],
        properties: {
          name: { type: 'string', description: 'Ürün adı, faturada yazdığı gibi' },
          quantity: { type: 'number', description: 'Miktar' },
          unit: { ...nullable('string'), description: 'Birim: KG, G, LT, ML, ADET, KOLİ, PAKET vb.' },
          unitPrice: { ...nullable('number'), description: 'KDV hariç, indirim öncesi birim fiyat' },
          discount: { ...nullable('number'), description: 'Satırdaki toplam indirim tutarı (₺); yoksa null' },
          vatPct: { ...nullable('number'), description: 'KDV oranı yüzde, ör. 1, 10, 20' },
          lineTotal: { ...nullable('number'), description: 'Satır tutarı: KDV hariç, indirim sonrası' },
        },
      },
    },
    subtotal: { ...nullable('number'), description: 'KDV hariç toplam (mal/hizmet toplamı, indirimler düşülmüş)' },
    vatTotal: { ...nullable('number'), description: 'Toplam KDV' },
    total: { ...nullable('number'), description: 'Ödenecek genel toplam (KDV dahil)' },
    warnings: { type: 'array', items: { type: 'string' }, description: 'Okunamayan veya emin olunmayan yerler, Türkçe kısa notlar' },
  },
};

const PROMPT = `Bu bir restoranın tedarikçisinden gelen alış faturası (veya irsaliyesi). Faturadaki tüm ürün satırlarını çıkar.
- Sayılar Türkçe biçimde yazılmış olabilir (1.234,56 = 1234.56). JSON'da sayı olarak ver.
- Fiyatlar faturada KDV dahil yazılmışsa KDV oranını kullanarak KDV hariç birim fiyata çevir ve bunu warnings'e not et.
- Taşıma, ambalaj gibi ürün olmayan satırları da satır olarak ver; toplam / ara toplam / KDV satırlarını satır olarak verme.
- Okunamayan bir değeri tahmin etme: null bırak ve warnings'e yaz.
- Tarih YYYY-MM-DD biçiminde olsun.`;

/** Fatura görselini/PDF'ini okur; { invoiceNo, date, supplierName, lines[], …, model } döner */
export async function extractInvoice({ mimeType, data }) {
  if (!AI_MIME.has(mimeType)) throw httpError(400, 'Yapay zeka ile okunabilen türler: PDF, JPG, PNG, WEBP');
  if (typeof data !== 'string' || !data) throw httpError(400, 'Dosya boş');
  if (Buffer.byteLength(data, 'base64') > (mimeType === MIME.pdf ? MAX_FILE : 5 * 1024 * 1024)) {
    throw httpError(413, mimeType === MIME.pdf ? 'PDF en çok 15 MB olabilir' : 'Görsel en çok 5 MB olabilir');
  }
  const source = { type: 'base64', media_type: mimeType, data };
  const block = mimeType === MIME.pdf ? { type: 'document', source } : { type: 'image', source };
  let res;
  try {
    res = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [block, { type: 'text', text: PROMPT }] }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw httpError(503, 'Yapay zeka anahtarı geçersiz veya yetkisiz (ANTHROPIC_API_KEY)');
    if (e instanceof Anthropic.RateLimitError) throw httpError(429, 'Yapay zeka şu an yoğun; birkaç saniye sonra tekrar deneyin');
    if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) {
      throw httpError(402, 'Yapay zeka hesabında kredi yok. console.anthropic.com → Plans & Billing bölümünden kredi yükleyin; yüklenince fatura okuma hemen çalışır.');
    }
    if (e instanceof Anthropic.BadRequestError) throw httpError(400, `Dosya okunamadı: ${e.message}`);
    if (e instanceof Anthropic.APIError) throw httpError(502, `Yapay zeka hatası (${e.status ?? 'bağlantı'}): ${e.message}`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw httpError(422, 'Yapay zeka bu dosyayı işlemedi; başka bir fotoğraf veya PDF deneyin');
  if (res.stop_reason === 'max_tokens') throw httpError(422, 'Fatura çok uzun; sayfaları ayırıp yükleyin');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let out;
  try { out = JSON.parse(text); } catch { throw httpError(502, 'Yapay zeka yanıtı çözülemedi'); }
  if (!Array.isArray(out.lines)) out.lines = [];
  return { ...out, model: res.model, usage: { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0 } };
}

// ---------------------------------------------------------------- eşleştirme hafızası
export async function listInvoiceMappings() {
  const pool = await getPool();
  const r = await pool.request().query(`SELECT * FROM ${T('InvoiceMappings')}`);
  return r.recordset.map((x) => ({ key: x.LineKey, name: x.Name, ingredientId: x.IngredientId ?? null, factor: num(x.Factor), ignored: !!x.Ignored }));
}

async function saveMappingsTx(tx, list) {
  for (const m of (list ?? []).slice(0, 2000)) {
    const key = str(m.key, 200);
    if (!key) continue;
    await new sql.Request(tx).input('k', sql.NVarChar(200), key).input('n', sql.NVarChar(300), str(m.name, 300) ?? key)
      .input('i', ID, m.ignored ? null : str(m.ingredientId, 64)).input('f', DEC, num(m.factor)).input('g', sql.Bit, !!m.ignored)
      .query(`
        UPDATE ${T('InvoiceMappings')} SET Name=@n, IngredientId=@i, Factor=@f, Ignored=@g, UpdatedAt=SYSUTCDATETIME() WHERE LineKey=@k;
        IF @@ROWCOUNT = 0 INSERT INTO ${T('InvoiceMappings')} (LineKey, Name, IngredientId, Factor, Ignored) VALUES (@k, @n, @i, @f, @g);`);
  }
}

// ---------------------------------------------------------------- arşiv + mal girişi
const MOVE_COLS = [
  { name: 'Id', type: ID }, { name: 'MoveDate', type: sql.Date }, { name: 'MoveType', type: sql.NVarChar(12) },
  { name: 'IngredientId', type: ID }, { name: 'Qty', type: DEC }, { name: 'UnitPrice', type: DEC },
  { name: 'OrderId', type: ID }, { name: 'Note', type: sql.NVarChar(500) }, { name: 'InvoiceId', type: ID },
  { name: 'SupplierId', type: ID }, { name: 'InvoiceNo', type: sql.NVarChar(100) }, { name: 'InvoiceDate', type: sql.Date },
];

/** Aynı tedarikçiden aynı numaralı fatura daha önce işlendi mi */
export async function findInvoice(invoiceNo, supplierName) {
  if (!invoiceNo) return null;
  const pool = await getPool();
  const r = await pool.request().input('n', sql.NVarChar(100), invoiceNo).input('s', sql.NVarChar(200), supplierName ?? '')
    .query(`SELECT TOP 1 Id, InvoiceDate, CreatedAt, CreatedBy FROM ${T('Invoices')} WHERE InvoiceNo=@n AND ISNULL(SupplierName,'')=@s`);
  const x = r.recordset[0];
  return x ? { id: x.Id, date: isoDate(x.InvoiceDate), createdAt: x.CreatedAt?.toISOString?.() ?? '', createdBy: x.CreatedBy ?? '' } : null;
}

/**
 * Faturayı arşivler ve eşleşen satırları mal girişi yapar (tek transaction).
 * lines: [{ name, ingredientId, baseQty (temel birim), packagePrice (KDV hariç paket fiyatı; Stok sayfasındaki mal girişiyle aynı) }]
 */
export function saveInvoice(b, userName) {
  const d = toDate(b.date);
  const lines = (b.lines ?? []).filter((l) => l.ingredientId && Number(l.baseQty) > 0);
  if (!lines.length) throw httpError(400, 'Stoğa girecek eşleşmiş satır yok');
  let buf = null;
  if (b.file?.data) {
    buf = Buffer.from(String(b.file.data), 'base64');
    if (buf.length > MAX_FILE) throw httpError(413, 'Dosya en çok 15 MB olabilir');
  }
  return withTx(async (tx) => {
    if (b.invoiceNo && !b.force) {
      const dup = (await new sql.Request(tx).input('n', sql.NVarChar(100), str(b.invoiceNo, 100)).input('s', sql.NVarChar(200), b.supplierName ?? '')
        .query(`SELECT TOP 1 Id FROM ${T('Invoices')} WHERE InvoiceNo=@n AND ISNULL(SupplierName,'')=@s`)).recordset[0];
      if (dup) throw httpError(409, `Bu fatura (${b.invoiceNo}) daha önce işlenmiş`);
    }
    const ings = new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('Ingredients')}`)).recordset.map((r) => r.Id));
    const id = randomUUID();
    await new sql.Request(tx).input('id', ID, id).input('no', sql.NVarChar(100), str(b.invoiceNo, 100)).input('d', sql.Date, d)
      .input('sid', ID, str(b.supplierId, 64)).input('sn', sql.NVarChar(200), str(b.supplierName, 200))
      .input('sub', sql.Decimal(19, 4), num(b.subtotal)).input('tot', sql.Decimal(19, 4), num(b.total))
      .input('fn', sql.NVarChar(260), str(b.file?.name, 260)).input('mt', sql.NVarChar(100), str(b.file?.mimeType, 100))
      .input('data', sql.VarBinary(sql.MAX), buf).input('src', sql.NVarChar(12), ['xml', 'ai', 'manual'].includes(b.source) ? b.source : 'manual')
      .input('lines', sql.NVarChar(sql.MAX), JSON.stringify(b.lines ?? []).slice(0, 2_000_000)).input('by', sql.NVarChar(200), str(userName, 200))
      .query(`INSERT INTO ${T('Invoices')} (Id, InvoiceNo, InvoiceDate, SupplierId, SupplierName, Subtotal, Total, FileName, MimeType, FileData, Source, Lines, CreatedBy)
              VALUES (@id, @no, @d, @sid, @sn, @sub, @tot, @fn, @mt, @data, @src, @lines, @by)`);
    const note = `Fatura ${b.invoiceNo ?? ''}${b.supplierName ? ` · ${b.supplierName}` : ''}`.trim().slice(0, 500);
    const rows = lines.map((l) => {
      if (!ings.has(l.ingredientId)) throw httpError(400, `Hammadde bulunamadı: ${l.name}`);
      return [randomUUID(), d, 'purchase', l.ingredientId, Number(l.baseQty), num(l.packagePrice), null, note, id, str(b.supplierId, 64), str(b.invoiceNo, 100), d];
    });
    await insertMany(tx, 'StockMovements', MOVE_COLS, rows);
    await saveMappingsTx(tx, b.mappings);
    return { id, movements: rows.length };
  });
}

export async function listInvoices({ limit = 100 } = {}) {
  const pool = await getPool();
  const r = await pool.request().input('lim', sql.Int, Math.min(Math.max(Number(limit) || 100, 1), 500)).query(`
    SELECT TOP (@lim) i.Id, i.InvoiceNo, i.InvoiceDate, i.SupplierName, i.Subtotal, i.Total, i.FileName, i.MimeType, i.Source, i.CreatedBy, i.CreatedAt,
      DATALENGTH(i.FileData) AS Size, (SELECT COUNT(*) FROM ${T('StockMovements')} m WHERE m.InvoiceId = i.Id) AS Moves
    FROM ${T('Invoices')} i ORDER BY i.InvoiceDate DESC, i.CreatedAt DESC`);
  return r.recordset.map((x) => ({
    id: x.Id, invoiceNo: x.InvoiceNo ?? '', date: isoDate(x.InvoiceDate), supplierName: x.SupplierName ?? '', subtotal: num(x.Subtotal), total: num(x.Total),
    fileName: x.FileName ?? '', mimeType: x.MimeType ?? '', size: x.Size ?? 0, source: x.Source, createdBy: x.CreatedBy ?? '',
    createdAt: x.CreatedAt?.toISOString?.() ?? '', movements: x.Moves,
  }));
}

export async function getInvoiceFile(id) {
  const pool = await getPool();
  const x = (await pool.request().input('id', ID, id).query(`SELECT FileName, MimeType, FileData FROM ${T('Invoices')} WHERE Id=@id`)).recordset[0];
  if (!x || !x.FileData) throw httpError(404, 'Fatura dosyası yok');
  return { name: x.FileName || 'fatura', mimeType: x.MimeType || 'application/octet-stream', data: x.FileData };
}

/** Faturayı ve ondan oluşan stok girişlerini siler */
export function deleteInvoice(id) {
  return withTx(async (tx) => {
    const r = await new sql.Request(tx).input('id', ID, id).query(`
      DELETE FROM ${T('StockMovements')} WHERE InvoiceId=@id; DECLARE @m INT = @@ROWCOUNT;
      DELETE FROM ${T('Invoices')} WHERE Id=@id; SELECT @@ROWCOUNT AS n, @m AS m`);
    if (!r.recordset[0].n) throw httpError(404, 'Fatura bulunamadı');
    return { movements: r.recordset[0].m };
  });
}
