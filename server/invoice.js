import { randomUUID } from 'node:crypto';
import { aiEnabled, structured } from './ai.js';
import { T, getPool, insertMany, sql, withTx } from './db.js';
import { httpError } from './repo.js';
import { branchId } from './branch.js';

const br = (rq) => rq.input('br', sql.NVarChar(64), branchId());

/**
 * Faturalar: yapay zeka ile okuma (fotoğraf / PDF), arşiv (dosya veritabanında) ve mal girişi.
 * e-Fatura (UBL-XML) tarayıcıda çözülür; buraya yalnızca onaylanmış satırlar gelir.
 */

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
export { aiEnabled };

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
        required: ['name', 'quantity', 'unit', 'unitPrice', 'discount', 'vatPct', 'lineTotal', 'barcode'],
        properties: {
          name: { type: 'string', description: 'Ürün adı, faturada yazdığı gibi' },
          quantity: { type: 'number', description: 'Miktar' },
          unit: { ...nullable('string'), description: 'Birim: KG, G, LT, ML, ADET, KOLİ, PAKET vb.' },
          unitPrice: { ...nullable('number'), description: 'KDV hariç, indirim öncesi birim fiyat' },
          discount: { ...nullable('number'), description: 'Satırdaki toplam indirim tutarı (₺); yoksa null' },
          vatPct: { ...nullable('number'), description: 'KDV oranı yüzde, ör. 1, 10, 20' },
          lineTotal: { ...nullable('number'), description: 'Satır tutarı: KDV hariç, indirim sonrası' },
          barcode: { ...nullable('string'), description: 'Satırda yazıyorsa ürün barkodu veya ürün kodu; yoksa null' },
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
  const { data: out, model, usage } = await structured({
    content: [block, { type: 'text', text: PROMPT }], schema: SCHEMA, what: 'Fatura fotoğrafı/PDF okuma', badRequest: 'Dosya okunamadı',
  });
  if (!Array.isArray(out.lines)) out.lines = [];
  return { ...out, model, usage };
}

// ---------------------------------------------------------------- eşleştirme hafızası
// ---------------------------------------------------------------- PDF sütun şablonları
const PDF_FIELDS = ['name', 'qty', 'unit', 'price', 'discRate', 'discAmt', 'vatPct', 'vatAmt', 'total', 'code', 'seq', 'ignore'];

/** Tedarikçiye özel PDF tablo sütun eşleştirmeleri (yapay zekasız PDF okuma) */
export async function listPdfTemplates() {
  const pool = await getPool();
  const r = await pool.request().query(`SELECT * FROM ${T('InvoicePdfTemplates')}`);
  return r.recordset.map((x) => ({ key: x.SupplierKey, name: x.Name ?? '', headers: JSON.parse(x.Config), updatedBy: x.UpdatedBy ?? '' }));
}

export async function savePdfTemplate({ key, name, headers } = {}, userName) {
  const k = str(key, 120);
  if (!k) throw httpError(400, 'Tedarikçi anahtarı gerekli');
  if (!Array.isArray(headers) || !headers.length || headers.length > 40) throw httpError(400, 'Sütun listesi geçersiz');
  const clean = headers.map((h) => ({ text: String(h?.text ?? '').slice(0, 120), field: PDF_FIELDS.includes(h?.field) ? h.field : 'ignore' }));
  const f = new Set(clean.map((h) => h.field));
  if (!f.has('name') || !(f.has('qty') || f.has('total')) || !(f.has('price') || f.has('total'))) throw httpError(400, 'En az ürün adı, miktar veya tutar ve fiyat veya tutar sütunu seçilmeli');
  const pool = await getPool();
  await pool.request().input('k', sql.NVarChar(120), k).input('n', sql.NVarChar(200), str(name, 200)).input('c', sql.NVarChar(sql.MAX), JSON.stringify(clean))
    .input('by', sql.NVarChar(200), str(userName, 200)).query(`
      UPDATE ${T('InvoicePdfTemplates')} SET Name=@n, Config=@c, UpdatedBy=@by, UpdatedAt=SYSUTCDATETIME() WHERE SupplierKey=@k;
      IF @@ROWCOUNT = 0 INSERT INTO ${T('InvoicePdfTemplates')} (SupplierKey, Name, Config, UpdatedBy) VALUES (@k, @n, @c, @by);`);
  return { key: k, name: str(name, 200) ?? '', headers: clean };
}

export async function deletePdfTemplate(key) {
  const pool = await getPool();
  await pool.request().input('k', sql.NVarChar(120), key).query(`DELETE FROM ${T('InvoicePdfTemplates')} WHERE SupplierKey=@k`);
}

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
    await br(new sql.Request(tx)).input('id', ID, id).input('no', sql.NVarChar(100), str(b.invoiceNo, 100)).input('d', sql.Date, d)
      .input('sid', ID, str(b.supplierId, 64)).input('sn', sql.NVarChar(200), str(b.supplierName, 200))
      .input('sub', sql.Decimal(19, 4), num(b.subtotal)).input('tot', sql.Decimal(19, 4), num(b.total))
      .input('fn', sql.NVarChar(260), str(b.file?.name, 260)).input('mt', sql.NVarChar(100), str(b.file?.mimeType, 100))
      .input('data', sql.VarBinary(sql.MAX), buf).input('src', sql.NVarChar(12), ['xml', 'pdf', 'ai', 'manual'].includes(b.source) ? b.source : 'manual')
      .input('lines', sql.NVarChar(sql.MAX), JSON.stringify(b.lines ?? []).slice(0, 2_000_000)).input('by', sql.NVarChar(200), str(userName, 200))
      .query(`INSERT INTO ${T('Invoices')} (Id, InvoiceNo, InvoiceDate, SupplierId, SupplierName, Subtotal, Total, FileName, MimeType, FileData, Source, Lines, CreatedBy, BranchId)
              VALUES (@id, @no, @d, @sid, @sn, @sub, @tot, @fn, @mt, @data, @src, @lines, @by, @br)`);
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
  const r = await br(pool.request()).input('lim', sql.Int, Math.min(Math.max(Number(limit) || 100, 1), 500)).query(`
    SELECT TOP (@lim) i.Id, i.InvoiceNo, i.InvoiceDate, i.SupplierName, i.Subtotal, i.Total, i.FileName, i.MimeType, i.Source, i.CreatedBy, i.CreatedAt,
      DATALENGTH(i.FileData) AS Size, (SELECT COUNT(*) FROM ${T('StockMovements')} m WHERE m.InvoiceId = i.Id) AS Moves
    FROM ${T('Invoices')} i WHERE i.BranchId=@br ORDER BY i.InvoiceDate DESC, i.CreatedAt DESC`);
  return r.recordset.map((x) => ({
    id: x.Id, invoiceNo: x.InvoiceNo ?? '', date: isoDate(x.InvoiceDate), supplierName: x.SupplierName ?? '', subtotal: num(x.Subtotal), total: num(x.Total),
    fileName: x.FileName ?? '', mimeType: x.MimeType ?? '', size: x.Size ?? 0, source: x.Source, createdBy: x.CreatedBy ?? '',
    createdAt: x.CreatedAt?.toISOString?.() ?? '', movements: x.Moves,
  }));
}

export async function getInvoiceFile(id) {
  const pool = await getPool();
  const x = (await br(pool.request()).input('id', ID, id).query(`SELECT FileName, MimeType, FileData FROM ${T('Invoices')} WHERE Id=@id AND BranchId=@br`)).recordset[0];
  if (!x || !x.FileData) throw httpError(404, 'Fatura dosyası yok');
  return { name: x.FileName || 'fatura', mimeType: x.MimeType || 'application/octet-stream', data: x.FileData };
}

/** Faturayı ve ondan oluşan stok girişlerini siler */
export function deleteInvoice(id) {
  return withTx(async (tx) => {
    const own = (await br(new sql.Request(tx)).input('id', ID, id).query(`SELECT 1 AS x FROM ${T('Invoices')} WHERE Id=@id AND BranchId=@br`)).recordset.length;
    if (!own) throw httpError(404, 'Fatura bulunamadı');
    const r = await new sql.Request(tx).input('id', ID, id).query(`
      DELETE FROM ${T('StockMovements')} WHERE InvoiceId=@id; DECLARE @m INT = @@ROWCOUNT;
      DELETE FROM ${T('Invoices')} WHERE Id=@id; SELECT @@ROWCOUNT AS n, @m AS m`);
    if (!r.recordset[0].n) throw httpError(404, 'Fatura bulunamadı');
    return { movements: r.recordset[0].m };
  });
}
