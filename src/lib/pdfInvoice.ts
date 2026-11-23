import type { InvoiceLine, ParsedInvoice } from './invoice';

/**
 * Yapay zekasız PDF fatura okuma (bilgisayarda üretilmiş, içinde metin olan PDF'ler).
 * pdf.js'in verdiği konumlu metin parçalarından satırlar kurulur, tablo başlığı bulunur ve
 * sütunlar başlık konumlarına göre ayrılır. GİB e-Fatura/e-Arşiv karekodu (JSON) varsa
 * fatura no, tarih, vergi no ve toplamlar oradan alınır.
 * Bu dosya tarayıcıya bağımlı değildir (testlerde çalışır); PDF'ten metin çıkarma pdfExtract.ts'te.
 */

export interface TextItem { str: string; x: number; y: number; w: number; h: number }
export interface Cell { text: string; x0: number; x1: number }
export interface Line { y: number; h: number; cells: Cell[]; page: number }
export interface PdfPage { width: number; height: number; items: TextItem[] }

export type Field = 'name' | 'qty' | 'unit' | 'price' | 'discRate' | 'discAmt' | 'vatPct' | 'vatAmt' | 'total' | 'code' | 'seq' | 'ignore';
export const FIELD_LABEL: Record<Field, string> = {
  name: 'Ürün adı', qty: 'Miktar', unit: 'Birim', price: 'Birim fiyat', discRate: 'İskonto %', discAmt: 'İskonto tutarı',
  vatPct: 'KDV %', vatAmt: 'KDV tutarı', total: 'Satır tutarı (KDV hariç)', code: 'Ürün kodu / barkod', seq: 'Sıra no', ignore: '— Kullanma —',
};

/** Tedarikçiye özel sütun eşleştirmesi: başlık hücresi metni → alan */
export interface PdfTemplate { key: string; name: string; headers: { text: string; field: Field }[] }

// ------------------------------------------------------------------ yardımcılar
export const norm = (s: string) => s.toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c] ?? c)
  .replace(/\s+/g, ' ').trim();

/** "1.234,56", "1,234.56", "%10", "12,50 TL" → sayı */
export function parseNum(s: string | null | undefined): number | null {
  if (!s) return null;
  let t = s.replace(/\s|tl|try|₺|%| /gi, '');
  const m = /-?[\d.,]+/.exec(t);
  if (!m) return null;
  t = m[0];
  const lastDot = t.lastIndexOf('.'), lastComma = t.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (lastComma >= 0) {
    // "1,234" (binlik) nadir; Türkçe faturalarda virgül ondalıktır
    t = /^\d{1,3}(,\d{3}){2,}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  } else if (lastDot >= 0) {
    // "1.234" veya "12.500.000" binlik; "12.5" ondalık
    if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
const isNumeric = (s: string) => /^[-%₺\s]*[\d.,]+\s*(tl|try|₺|%)?$/i.test(s.trim());

/** Tarihi YYYY-AA-GG yapar */
export function isoDate(s: string | null | undefined): string | null {
  if (!s) return null;
  let m = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /(\d{1,2})[-./](\d{1,2})[-./](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

// ------------------------------------------------------------------ satırlar
/** Konumlu metin parçalarını satır ve hücrelere ayırır (y yukarı doğru artar: pdf.js koordinatı) */
export function buildLines(page: PdfPage, pageNo = 1): Line[] {
  const items = page.items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; h: number; items: TextItem[] }[] = [];
  for (const it of items) {
    const tol = Math.max(2, Math.min(it.h || 8, 12) * 0.45);
    const r = rows.find((x) => Math.abs(x.y - it.y) <= tol);
    if (r) { r.items.push(it); r.h = Math.max(r.h, it.h); } else rows.push({ y: it.y, h: it.h || 8, items: [it] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    const its = r.items.sort((a, b) => a.x - b.x);
    const cells: Cell[] = [];
    for (const it of its) {
      const last = cells[cells.length - 1];
      const gap = last ? it.x - last.x1 : Infinity;
      // aynı hücre: boşluk karakter genişliğine yakın (sütunlar arası boşluk daha geniş)
      if (last && gap < Math.max(3, (it.h || 8) * 0.45)) { last.text += (gap > 0.8 && !last.text.endsWith(' ') && !it.str.startsWith(' ') ? ' ' : '') + it.str; last.x1 = Math.max(last.x1, it.x + it.w); }
      else cells.push({ text: it.str, x0: it.x, x1: it.x + it.w });
    }
    cells.forEach((c) => { c.text = c.text.replace(/\s+/g, ' ').trim(); });
    return { y: r.y, h: r.h, cells: cells.filter((c) => c.text), page: pageNo };
  });
}

// ------------------------------------------------------------------ başlık tanıma
/** Başlık hücresinin hangi alan olduğunu tahmin eder */
export function guessField(text: string): Field | null {
  const t = norm(text);
  if (!t) return null;
  if (/diger vergi|otv|tevkifat|neden/.test(t)) return 'ignore';
  if (/(kdv|vergi)/.test(t) && /(oran|%)/.test(t)) return 'vatPct';
  if (/kdv/.test(t) && /tutar/.test(t)) return 'vatAmt';
  if (/^kdv$|^kdv ?%$/.test(t)) return 'vatPct';
  if (/(iskonto|indirim|isk\.?\b)/.test(t)) return /tutar/.test(t) ? 'discAmt' : 'discRate';
  if (/birim ?fiyat|b\.? ?fiyat|^fiyat|fiyati|^b\.?f\.?$/.test(t)) return 'price';
  if (/miktar|^adet$|^mkt\.?$|^miktari$/.test(t)) return 'qty';
  if (/^birim$|^br\.?$|olcu/.test(t)) return 'unit';
  if (/tutar|toplam|total|^net$/.test(t)) return 'total';
  if (/^(sira|sira no|s\.? ?no|no|#|sn)\.?$/.test(t)) return 'seq';
  if (/kod|barkod|gtin/.test(t)) return 'code';
  if (/mal|hizmet|urun|aciklama|cins|malzeme|tanim|stok adi|^adi$/.test(t)) return 'name';
  return null;
}

export interface Column { field: Field; x0: number; x1: number; cx: number; text: string }

/** Bir satır (ve hemen altındaki 1–2 satır: sarılmış başlık) başlık mı; öyleyse sütunlar */
function headerAt(lines: Line[], i: number, template?: PdfTemplate | null): { cols: Column[]; used: number } | null {
  // sarılmış başlıkları birleştir: yakın satırların hücreleri yatay örtüşüyorsa aynı sütuna eklenir
  const tryMerge = (n: number) => {
    const cols: { text: string; x0: number; x1: number }[] = lines[i].cells.map((c) => ({ ...c }));
    for (let k = 1; k < n; k++) {
      const l = lines[i + k];
      if (!l || l.page !== lines[i].page || lines[i + k - 1].y - l.y > Math.max(lines[i].h, 8) * 1.8) return null;
      // sayı içeren satır başlığın parçası olamaz (kalem satırı başladı)
      if (l.cells.some((c) => isNumeric(c.text))) return null;
      for (const c of l.cells) {
        const o = cols.find((x) => Math.min(x.x1, c.x1) - Math.max(x.x0, c.x0) > 0 || Math.abs((x.x0 + x.x1) / 2 - (c.x0 + c.x1) / 2) < 12);
        if (o) { o.text += ` ${c.text}`; o.x0 = Math.min(o.x0, c.x0); o.x1 = Math.max(o.x1, c.x1); } else cols.push({ ...c });
      }
    }
    return cols.sort((a, b) => a.x0 - b.x0);
  };
  let best: { cols: Column[]; used: number; score: number } | null = null;
  for (const n of [1, 2, 3, 4, 5]) {
    const merged = tryMerge(n);
    if (!merged) break;
    let cols: Column[];
    if (template) {
      const used = new Set<number>();
      cols = [];
      for (const h of template.headers) {
        const j = merged.findIndex((c, k) => !used.has(k) && norm(c.text) === h.text);
        if (j < 0) { cols = []; break; }
        used.add(j);
        cols.push({ field: h.field, x0: merged[j].x0, x1: merged[j].x1, cx: (merged[j].x0 + merged[j].x1) / 2, text: merged[j].text });
      }
      if (cols.length !== template.headers.length) continue;
    } else {
      cols = merged.map((c) => ({ field: guessField(c.text) ?? 'ignore', x0: c.x0, x1: c.x1, cx: (c.x0 + c.x1) / 2, text: c.text }));
      // sayısal hücre içeren satır başlık olamaz
      if (merged.some((c) => isNumeric(c.text))) continue;
    }
    const f = new Set(cols.map((c) => c.field));
    const ok = f.has('name') && (f.has('qty') || f.has('total')) && (f.has('price') || f.has('total'));
    if (!ok) continue;
    // farklı alan sayısı ödüllendirilir, aynı alanın tekrarı (yarım kalmış sarılmış başlık) cezalandırılır
    const named = cols.filter((c) => c.field !== 'ignore').map((c) => c.field);
    const score = new Set(named).size * 10 - (named.length - new Set(named).size) * 5 - n;
    if (!best || score > best.score) best = { cols: cols.sort((a, b) => a.x0 - b.x0), used: n, score };
  }
  return best ? { cols: best.cols, used: best.used } : null;
}

const STOP = /(ara ?toplam|mal ?hizmet toplam|toplam iskonto|hesaplanan|vergiler dahil|odenecek|genel toplam|yalniz|^toplam\b|kdv matrah|vergi haric|toplam tutar|banka|iban)/;

// ------------------------------------------------------------------ karekod
/** GİB e-Fatura/e-Arşiv karekodu: {"vkntckn":"…","no":"…","tarih":"…","odenecek":"…", "hesaplanankdv(20)":"…", …} */
export function parseGibQr(raw: string | null | undefined): Partial<ParsedInvoice> | null {
  if (!raw) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(raw.trim()); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  const g = (k: string) => { const e = Object.entries(o).find(([x]) => norm(x) === k); return e ? String(e[1]) : null; };
  const num = (k: string) => parseNum(g(k)?.replace(',', '.') ?? null);
  const vat = Object.entries(o).filter(([k]) => norm(k).startsWith('hesaplanankdv')).reduce((a, [, v]) => a + (Number(String(v).replace(',', '.')) || 0), 0);
  const total = num('odenecek') ?? num('vergidahil');
  const incl = num('vergidahil') ?? total;
  if (!g('no') && !total) return null;
  return {
    invoiceNo: g('no'), date: isoDate(g('tarih')), supplierTaxId: g('vkntckn'), currency: g('parabirimi'),
    total, vatTotal: vat || null, subtotal: incl !== null && vat ? Math.round((incl - vat) * 100) / 100 : num('malhizmettoplam'),
  };
}

// ------------------------------------------------------------------ çözümleme
export interface PdfParseResult {
  invoice: ParsedInvoice;
  /** başlık bulundu mu (bulunamadıysa sütun eşleştirme gerekir) */
  headerFound: boolean;
  /** sütun eşleştirmesi için aday başlık satırları (ilk sayfa) */
  candidates: { index: number; cells: string[] }[];
  /** sayfalardan çıkan satırlar (eşleştirme ekranı için) */
  lines: Line[];
  /** metin yok: taranmış PDF / fotoğraf */
  noText: boolean;
  columns: Column[];
}

/** Konumlu metinden fatura (template verilirse onun başlığı aranır) */
export function parsePdfInvoice(pages: PdfPage[], opts: { qr?: string | null; template?: PdfTemplate | null } = {}): PdfParseResult {
  const lines = pages.flatMap((p, k) => buildLines(p, k + 1));
  const all = lines.map((l) => l.cells.map((c) => c.text).join('  ')).join('\n');
  const noText = all.replace(/\s/g, '').length < 30;
  const warnings: string[] = [];

  // ---- tablo
  const out: (InvoiceLine & { _y: number; _page: number })[] = [];
  const texts: { y: number; page: number; name: string }[] = [];
  let cols: Column[] | null = null;
  let headerFound = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h = headerAt(lines, i, opts.template);
    if (h) { cols = h.cols; headerFound = true; i += h.used - 1; continue; }
    if (!cols) continue;
    const joined = norm(l.cells.map((c) => c.text).join(' '));
    // toplamlar bölümü: tablo biter (sonraki sayfada yeniden başlık aranır)
    if (STOP.test(joined) && !l.cells.some((c) => assign(c, cols!) === 'qty' && isNumeric(c.text))) { cols = null; continue; }
    const v: Partial<Record<Field, string>> = {};
    for (const c of l.cells) {
      const f = assign(c, cols);
      if (!f || f === 'ignore' || f === 'seq') continue;
      v[f] = v[f] ? `${v[f]} ${c.text}` : c.text;
    }
    const qtyCell = v.qty ? /^\s*([\d.,]+)\s*(.*)$/.exec(v.qty) : null;
    const qty = qtyCell ? parseNum(qtyCell[1]) : null;
    const price = parseNum(v.price ?? null);
    const total = parseNum(v.total ?? null);
    const hasNumbers = (qty !== null || !v.qty) && (price !== null || total !== null);
    if (hasNumbers && (qty !== null || total !== null)) {
      const q = qty ?? (price && total ? Math.round((total / price) * 1000) / 1000 : 1);
      const discRate = v.discRate ? parseNum(v.discRate) : null;
      const discAmt = v.discAmt ? parseNum(v.discAmt) : null;
      const disc = discAmt ?? (discRate && price ? Math.round(q * price * discRate) / 100 : null);
      out.push({
        name: (v.name ?? '').trim(), quantity: q, unit: (v.unit ?? qtyCell?.[2] ?? '').trim() || null,
        unitPrice: price, discount: disc || null, vatPct: v.vatPct ? parseNum(v.vatPct) : null,
        lineTotal: total ?? (price !== null ? Math.round((q * price - (disc ?? 0)) * 100) / 100 : null),
        barcode: v.code && /^[0-9A-Za-z\-.]{3,40}$/.test(v.code.replace(/\s/g, '')) ? v.code.replace(/\s/g, '') : null,
        _y: l.y, _page: l.page,
      });
    } else if (v.name && !Object.keys(v).some((k) => k !== 'name' && k !== 'code')) {
      texts.push({ y: l.y, page: l.page, name: v.name });
    }
  }
  // sarılmış ürün adları: yalnız metin içeren satır en yakın kalem satırına eklenir (üstteyse başa, alttaysa sona)
  for (const t of texts) {
    let best: (typeof out)[number] | null = null, d = Infinity;
    for (const r of out) if (r._page === t.page && Math.abs(r._y - t.y) < d) { d = Math.abs(r._y - t.y); best = r; }
    if (best && d < 30) best.name = t.y > best._y ? `${t.name} ${best.name}`.trim() : `${best.name} ${t.name}`.trim();
  }
  const items: InvoiceLine[] = out.filter((r) => r.name || r.lineTotal).map(({ _y, _page, ...r }) => ({ ...r, name: r.name || '?' })); // eslint-disable-line @typescript-eslint/no-unused-vars

  // ---- başlık bilgileri (metinden)
  const page1 = lines.filter((l) => l.page === 1);
  const sayinAt = page1.findIndex((l) => /^sayin\b/.test(norm(l.cells[0]?.text ?? '')) || /\bsayin\b/.test(norm(l.cells.map((c) => c.text).join(' '))));
  // satıcı bloğu sol üsttedir: her satırın yalnız ilk hücresi (sağdaki fatura bilgileri karışmasın)
  const sellerLines = (sayinAt > 0 ? page1.slice(0, sayinAt) : page1.slice(0, 12)).map((l) => l.cells[0]?.text ?? '').filter(Boolean);
  const sellerText = sellerLines.join('\n');
  const supplierName = sellerLines.find((s) => /(ltd|a\.?\s?ş|şti|sti|san\.|tic\.|gıda|gida|limited|anonim|ticaret)/i.test(s))
    ?? sellerLines.find((s) => !/(e-?fatura|e-?arşiv|e-?arsiv|fatura|irsaliye)/i.test(s) && s.length > 3) ?? null;
  const taxM = /(?:vkn|tckn|vergi\s*(?:kimlik\s*)?(?:no|numarası)|v\.?\s?no)\s*[:.]?\s*(\d{10,11})/i.exec(sellerText) ?? /\b(\d{10})\b/.exec(sellerText);
  const noM = /fatura\s*(?:no|numarası)\s*[:.]?\s*([A-Z0-9]{3,20})/i.exec(all) ?? /\b([A-Z0-9]{3}20\d{11})\b/.exec(all);
  const dateM = /fatura\s*tarihi\s*[:.]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4})/i.exec(all) ?? /(\d{1,2}[./-]\d{1,2}[./-]20\d{2})/.exec(all);
  /** satırdaki son tutar: ayrı hücrede ya da etiketle aynı hücrede ("Genel Toplam: 10.382,80") */
  const lastAmount = (l: Line) => {
    const nums = l.cells.map((c) => c.text).filter(isNumeric);
    if (nums.length) return parseNum(nums[nums.length - 1]);
    const m = l.cells.map((c) => c.text).join(' ').match(/-?\d[\d.]*,\d{1,2}|-?\d[\d,]*\.\d{2}\b/g);
    return m ? parseNum(m[m.length - 1]) : null;
  };
  const amount = (re: RegExp) => {
    for (const l of lines) if (re.test(norm(l.cells.map((c) => c.text).join(' ')))) { const v = lastAmount(l); if (v !== null) return v; }
    return null;
  };
  let vatLines = lines.filter((l) => /hesaplanan (kdv|katma)/.test(norm(l.cells.map((c) => c.text).join(' '))));
  if (!vatLines.length) vatLines = lines.filter((l) => /^(toplam )?kdv\b(?! ?matrah)/.test(norm(l.cells[0]?.text ?? '')) && l.cells.length <= 3);
  const vatSum = vatLines.reduce((a, l) => a + (lastAmount(l) ?? 0), 0);
  const total = amount(/odenecek/) ?? amount(/vergiler dahil|genel toplam|kdv dahil toplam/);
  const vatTotal = vatSum ? Math.round(vatSum * 100) / 100 : null;
  const subtotal = amount(/vergi haric|ara ?toplam|kdv haric/) ?? (total !== null && vatTotal !== null ? Math.round((total - vatTotal) * 100) / 100 : amount(/mal ?hizmet toplam/));

  let invoice: ParsedInvoice = {
    invoiceNo: noM?.[1] ?? null, date: isoDate(dateM?.[1]), supplierName, supplierTaxId: taxM?.[1] ?? null, currency: 'TRY',
    lines: items, subtotal, vatTotal, total, warnings,
  };
  // karekod (varsa) metinden daha güvenilir
  const qr = parseGibQr(opts.qr);
  if (qr) {
    invoice = { ...invoice, ...Object.fromEntries(Object.entries(qr).filter(([, v]) => v !== null && v !== undefined)) } as ParsedInvoice;
    warnings.push('Fatura no, tarih ve toplamlar faturadaki GİB karekodundan alındı.');
  }
  if (noText) warnings.push('PDF içinde metin yok (taranmış belge). Satırları elle girin veya yapay zeka ile okuyun.');
  else if (!headerFound) warnings.push('Kalem tablosunun başlığı tanınmadı. "Sütunları eşleştir" ile bu tedarikçi için bir kez eşleştirin.');
  else if (!items.length) warnings.push('Tabloda kalem satırı bulunamadı.');

  const candidates = page1.map((l, index) => ({ index: lines.indexOf(l), cells: l.cells.map((c) => c.text), n: l.cells.length, num: l.cells.some((c) => isNumeric(c.text)), _i: index }))
    .filter((c) => c.n >= 3 && !c.num).slice(0, 40).map(({ index, cells }) => ({ index, cells }));
  return { invoice, headerFound, candidates, lines, noText, columns: cols ?? [] };
}

const TEXT_FIELDS = new Set<Field>(['name', 'unit', 'code']);
/** Hücreyi başlık sütununa atar: hücre merkezi hangi sütun aralığındaysa. Rakamsız metin sayısal sütuna düşerse en yakın metin sütununa gider. */
function assign(c: Cell, cols: Column[]): Field | null {
  const f = assignByPos(c, cols);
  if (f && !TEXT_FIELDS.has(f) && f !== 'ignore' && !/\d/.test(c.text)) {
    const cx = (c.x0 + c.x1) / 2;
    const t = cols.filter((x) => TEXT_FIELDS.has(x.field)).sort((a, b) => Math.abs(a.cx - cx) - Math.abs(b.cx - cx))[0];
    if (t) return t.field;
  }
  return f;
}
function assignByPos(c: Cell, cols: Column[]): Field | null {
  const cx = (c.x0 + c.x1) / 2;
  // sınırlar: komşu sütun merkezlerinin ortası
  for (let k = 0; k < cols.length; k++) {
    const left = k === 0 ? -Infinity : (cols[k - 1].cx + cols[k].cx) / 2;
    const right = k === cols.length - 1 ? Infinity : (cols[k].cx + cols[k + 1].cx) / 2;
    if (cx >= left && cx < right) return cols[k].field;
  }
  return null;
}

/** Eşleştirme ekranında seçilen başlık satırından şablon */
export function templateFrom(lines: Line[], index: number, fields: Field[], key: string, name: string): PdfTemplate {
  return { key, name, headers: lines[index].cells.map((c, k) => ({ text: norm(c.text), field: fields[k] ?? 'ignore' })) };
}

/** Şablon anahtarı: vergi no, yoksa tedarikçi adı */
export const templateKey = (inv: Pick<ParsedInvoice, 'supplierTaxId' | 'supplierName'>) =>
  inv.supplierTaxId ? `vkn:${inv.supplierTaxId}` : inv.supplierName ? `ad:${norm(inv.supplierName).slice(0, 80)}` : '';
