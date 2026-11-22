import * as XLSX from 'xlsx';
import { searchKey, suggestIngredient } from '../components/IngredientPicker';
import type { PosField, PosMapping, PosTemplate } from '../types';

/**
 * POS (yazar kasa) satış raporu içe aktarma yardımcıları.
 * Akış: dosya → satırlar → başlık satırı → sütun eşleştirme → satış satırları → ürün eşleştirme → günlük toplamlar.
 * Hepsi saf fonksiyonlar; arayüz `PosImportPage`'te.
 */

export type Cell = string | number | boolean | Date | null;
export interface Sheet { name: string; rows: Cell[][] }
export type ColMap = Partial<Record<PosField, number>>;

export const FIELD_LABELS: Record<PosField, string> = {
  name: 'Ürün adı', qty: 'Adet', amount: 'Tutar (satır toplamı)', unitPrice: 'Birim fiyat', discount: 'İndirim', date: 'Tarih',
};
export const REQUIRED: PosField[] = ['name', 'qty'];

// ------------------------------------------------------------------ dosya okuma

/** Metin dosyasını çözer: önce UTF-8, olmazsa Türkçe Windows kod sayfası (eski POS'lar) */
export function decodeText(buf: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1254').decode(buf);
  }
}

/** Ayırıcıyı tahmin eder: ilk satırlarda en tutarlı geçen ; , \t | */
export function sniffDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ',', bestScore = -1;
  for (const d of [';', '\t', ',', '|']) {
    const counts = lines.map((l) => splitCsvLine(l, d).length - 1);
    const max = Math.max(0, ...counts);
    if (!max) continue;
    // çok satırda aynı sayıda ayırıcı olması tutarlılık göstergesi
    const same = counts.filter((c) => c === max).length;
    const score = same * 10 + max;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

function splitCsvLine(line: string, d: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** CSV/TXT metnini hücrelere böler (değerler metin kalır; sayı/tarih çözümü sonra yapılır) */
export function parseCsv(text: string): Cell[][] {
  const d = sniffDelimiter(text);
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => splitCsvLine(l, d).map((c) => (c.trim() === '' ? null : c.trim())));
}

/** Excel (xlsx/xls) veya CSV dosyasını sayfalara ayırır */
export function readFile(buf: ArrayBuffer, fileName: string): Sheet[] {
  if (/\.(csv|txt|tsv)$/i.test(fileName)) return [{ name: 'CSV', rows: parseCsv(decodeText(buf)) }];
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  return wb.SheetNames.map((name) => ({
    name,
    rows: (XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false }) as Cell[][])
      .map((r) => r.map((c) => (typeof c === 'string' ? (c.trim() || null) : c))),
  })).filter((s) => s.rows.length);
}

// ------------------------------------------------------------------ değer çözümleme

/** "1.234,56" · "1,234.56" · "12,5" · "₺ 45" · "%10" → sayı; çözülemezse null */
export function parseNum(v: Cell): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean' || v instanceof Date) return null;
  let s = String(v).replace(/[\s ₺$€%]|TL|TRY/gi, '');
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  if (!/^[-+]?[\d.,]+$/.test(s)) return null;
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // ikisi de varsa sonda olan ondalık ayırıcıdır
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    // yalnızca virgül: birden çoksa binlik, tekse ondalık ("12,5"; "1,250" de 1,25 sayılır — Türkçe biçim)
    s = (s.match(/,/g)!.length > 1) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastDot >= 0 && s.match(/\./g)!.length > 1) {
    s = s.replace(/\./g, ''); // "1.234.567"
  } else if (lastDot >= 0 && /^\d{1,3}\.\d{3}$/.test(s.replace(/^[-+]/, ''))) {
    s = s.replace('.', ''); // "1.250" Türkçe binlik
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -Math.abs(n) : n;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};

/** Date nesnesi, Excel seri numarası, "21.11.2026", "21/11/2026 23:10", "2026-11-21" → "YYYY-MM-DD" */
export function parseDate(v: Cell): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    // SheetJS tarihleri yerel saat yarım gece olarak verir; saat dilimi kaymasını önlemek için 12 saat ekle
    const d = new Date(v.getTime() + 12 * 3600000);
    return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  if (typeof v === 'number') {
    if (v < 30000 || v > 80000) return null; // makul Excel tarih aralığı (1982–2119)
    const p = XLSX.SSF.parse_date_code(v);
    return p ? iso(p.y, p.m, p.d) : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{2,4})/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  return null;
}

// ------------------------------------------------------------------ başlık ve sütunlar

export const normHeader = (h: Cell) => searchKey(String(h ?? '')).trim().replace(/\s+/g, ' ');
/** POS ürün adının eşleştirme anahtarı (büyük/küçük harf, Türkçe karakter ve boşluk farkı önemsiz) */
export const posKey = (name: string) => searchKey(name).trim().replace(/\s+/g, ' ');

const PATTERNS: [PosField, RegExp][] = [
  ['date', /^(islem |satis |fis )?tarih|^date|^gun$/],
  ['discount', /indirim|iskonto|discount/],
  ['unitPrice', /birim fiyat|^fiyat|^birim fiyati|unit price|^price/],
  ['amount', /tutar|toplam|ciro|^net|amount|total|hasilat|satis degeri/],
  ['qty', /^adet|miktar|^qty|quantity|satis adedi|satilan|^sayi|^adt/],
  ['name', /urun|stok ad|^ad$|^adi$|aciklama|^item|product|malzeme|^menu|^tanim|^isim|cinsi/],
];

/** Başlık adlarından sütunları tahmin eder */
export function guessColumns(headers: Cell[]): ColMap {
  const out: ColMap = {};
  const used = new Set<number>();
  for (const [field, re] of PATTERNS) {
    const idx = headers.findIndex((h, i) => !used.has(i) && re.test(normHeader(h)));
    if (idx >= 0) { out[field] = idx; used.add(idx); }
  }
  // "ürün kodu" gibi bir sütun ad olarak seçildiyse ve başka bir "ad" sütunu varsa onu tercih et
  if (out.name !== undefined && /kod|code|no$/.test(normHeader(headers[out.name]))) {
    const alt = headers.findIndex((h, i) => !used.has(i) && /ad|aciklama|tanim/.test(normHeader(h)) && !/kod|code/.test(normHeader(h)));
    if (alt >= 0) out.name = alt;
  }
  return out;
}

/** Başlık satırını bulur: ürün adı + adet sütunu tahmin edilebilen ilk satır; yoksa en çok metin içeren satır */
export function detectHeader(rows: Cell[][]): number {
  const limit = Math.min(rows.length, 30);
  for (let i = 0; i < limit; i++) {
    const g = guessColumns(rows[i]);
    if (g.name !== undefined && g.qty !== undefined) return i;
  }
  let best = 0, bestN = -1;
  for (let i = 0; i < limit; i++) {
    const n = rows[i].filter((c) => typeof c === 'string' && parseNum(c) === null).length;
    if (n > bestN) { best = i; bestN = n; }
  }
  return best;
}

/** Başlığın üstündeki satırlarda (rapor başlığı) geçen ilk tarih — Z raporlarında genelde "Tarih: 21.11.2026" */
export function dateAbove(rows: Cell[][], headerRow: number): string | null {
  for (let i = 0; i < headerRow; i++) {
    for (const c of rows[i]) {
      const d = parseDate(c) ?? (typeof c === 'string' ? parseDate(c.replace(/^.*?(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}).*$/, '$1')) : null);
      if (d) return d;
    }
  }
  return null;
}

/** Kayıtlı şablonlardan bu başlıklara uyanı bulur (eşleşen sütun adları dosyada olmalı) */
export function findTemplate(templates: PosTemplate[], headers: Cell[]): { template: PosTemplate; cols: ColMap } | null {
  const norm = headers.map(normHeader);
  let best: { template: PosTemplate; cols: ColMap; n: number } | null = null;
  for (const t of templates) {
    const cols: ColMap = {};
    let ok = true;
    for (const [f, h] of Object.entries(t.config.columns ?? {}) as [PosField, string][]) {
      const idx = norm.indexOf(normHeader(h));
      if (idx < 0) { ok = false; break; }
      cols[f] = idx;
    }
    if (!ok || cols.name === undefined || cols.qty === undefined) continue;
    const n = Object.keys(cols).length;
    if (!best || n > best.n) best = { template: t, cols, n };
  }
  return best && { template: best.template, cols: best.cols };
}

export function templateConfig(headers: Cell[], cols: ColMap) {
  const columns: Partial<Record<PosField, string>> = {};
  for (const [f, i] of Object.entries(cols) as [PosField, number][]) if (i !== undefined && headers[i] != null) columns[f] = String(headers[i]);
  return { headers: headers.map((h) => String(h ?? '')), columns };
}

// ------------------------------------------------------------------ satış satırları

export interface PosLine {
  row: number;            // dosyadaki satır no (1'den)
  date: string | null;
  name: string;
  key: string;
  qty: number;
  amount: number | null;  // satırın gerçek tutarı (indirim sonrası)
  discount: number | null;
}

const TOTAL_RE = /^(genel |ara |kdv |)?(toplam|total|yekun|tutar)\b|^kdv\b|^(nakit|kredi karti|kart|odeme)\b/;

export function extractLines(rows: Cell[][], headerRow: number, cols: ColMap): { lines: PosLine[]; skipped: { row: number; reason: string; text: string }[] } {
  const lines: PosLine[] = [];
  const skipped: { row: number; reason: string; text: string }[] = [];
  if (cols.name === undefined || cols.qty === undefined) return { lines, skipped };
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    const rawName = r[cols.name];
    const name = rawName === null || rawName === undefined ? '' : String(rawName).trim();
    const text = r.filter((c) => c !== null).map(String).join(' · ').slice(0, 120);
    if (!name) { if (r.some((c) => c !== null)) skipped.push({ row: i + 1, reason: 'Ürün adı boş', text }); continue; }
    if (TOTAL_RE.test(posKey(name))) { skipped.push({ row: i + 1, reason: 'Toplam/ödeme satırı', text }); continue; }
    const qty = parseNum(r[cols.qty]);
    if (qty === null || qty === 0) { skipped.push({ row: i + 1, reason: 'Adet yok', text }); continue; }
    const unitPrice = cols.unitPrice !== undefined ? parseNum(r[cols.unitPrice]) : null;
    let amount = cols.amount !== undefined ? parseNum(r[cols.amount]) : null;
    if (amount === null && unitPrice !== null) amount = unitPrice * qty;
    const discount = cols.discount !== undefined ? parseNum(r[cols.discount]) : null;
    const date = cols.date !== undefined ? parseDate(r[cols.date]) : null;
    lines.push({ row: i + 1, date, name, key: posKey(name), qty, amount, discount: discount === null ? null : Math.abs(discount) });
  }
  return { lines, skipped };
}

// ------------------------------------------------------------------ eşleştirme ve toplama

export interface PosName { key: string; name: string; qty: number; amount: number; rows: number }

/** Dosyadaki farklı POS ürün adları (adet ve tutar toplamıyla; çoktan aza) */
export function distinctNames(lines: PosLine[]): PosName[] {
  const m = new Map<string, PosName>();
  for (const l of lines) {
    const x = m.get(l.key) ?? { key: l.key, name: l.name, qty: 0, amount: 0, rows: 0 };
    x.qty += l.qty; x.amount += l.amount ?? 0; x.rows++;
    m.set(l.key, x);
  }
  return [...m.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'tr'));
}

/** POS adına en uygun ürünü önerir: anahtar birebir aynıysa o, değilse kelime benzerliği */
export function suggestProduct<T extends { id: string; name: string }>(products: T[], posName: string): T | undefined {
  const k = posKey(posName);
  return products.find((p) => posKey(p.name) === k) ?? suggestIngredient(products, posName);
}

export type Resolution = { productId: string } | { ignored: true } | null;
export const resolve = (m: PosMapping | undefined, productExists: (id: string) => boolean): Resolution =>
  !m ? null : m.ignored ? { ignored: true } : m.productId && productExists(m.productId) ? { productId: m.productId } : null;

export interface DayItem { productId: string; qty: number; amount: number; hasAmount: boolean; discount: number; compQty: number; posNames: string[] }
export interface Day { date: string; items: DayItem[] }

/**
 * Satırları güne ve ürüne göre toplar. Eşleşmeyen ve yok sayılan adlar dışarıda kalır.
 * İade (eksi adet) aynı ürünün adedinden düşülür; toplamı 0 veya altı kalan ürün atlanır.
 * Tutarı 0 olan satırlar ikram sayılır.
 */
export function aggregate(lines: PosLine[], productOf: (key: string) => string | null, fallbackDate: string): Day[] {
  const days = new Map<string, Map<string, DayItem>>();
  for (const l of lines) {
    const pid = productOf(l.key);
    if (!pid) continue;
    const date = l.date ?? fallbackDate;
    const day = days.get(date) ?? new Map<string, DayItem>();
    days.set(date, day);
    const it = day.get(pid) ?? { productId: pid, qty: 0, amount: 0, hasAmount: false, discount: 0, compQty: 0, posNames: [] };
    it.qty += l.qty;
    if (l.amount !== null) { it.amount += l.amount; it.hasAmount = true; }
    // ikram satırının "indirim" sütunu (ürünün tam fiyatı) indirime eklenmez; ikram adedi olarak ayrı görünür
    if (l.amount === 0 && l.qty > 0) it.compQty += l.qty;
    else if (l.discount) it.discount += l.discount;
    if (!it.posNames.includes(l.name)) it.posNames.push(l.name);
    day.set(pid, it);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, m]) => ({
    date,
    items: [...m.values()].filter((i) => i.qty > 0).map((i) => ({ ...i, qty: round(i.qty, 4), amount: round(i.amount, 2), discount: round(i.discount, 2), compQty: round(i.compQty, 4) })),
  })).filter((d) => d.items.length);
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
