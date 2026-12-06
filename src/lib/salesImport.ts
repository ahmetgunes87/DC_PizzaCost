import * as XLSX from 'xlsx';
import { saveWorkbook } from './download';
import { today } from './format';

/** Satış Girişi sayfasında Excel'den toplu yükleme: ürün adı + adet (+ isteğe bağlı tarih) */

export interface SalesSheetResult {
  matched: { productId: string; qty: number }[];
  unmatched: { name: string; qty: number }[];
  /** dosyadaki farklı tarihler (tarih sütunu yoksa boş) */
  dates: string[];
  /** okunan ürün satırı sayısı (adet > 0) */
  read: number;
}

// I/İ/ı farkı eşleşmeyi bozmasın (POS çıktılarında "PIZZA" ↔ "Pizza" gibi)
export const normName = (s: string) => s.toLocaleLowerCase('tr').normalize('NFC').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();

export function num(v: unknown): number | null {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/\s/g, '').replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return isFinite(n) ? n : null;
}

export function isoDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) {
    const d = new Date(v.getTime() - v.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 10);
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const p = XLSX.SSF.parse_date_code(v);
    return p ? `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : null;
  }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

const QTY = /adet|miktar|qty|quantity/;
const QTY2 = /satış|satis|sayı|sayi/;
const MONEY = /tutar|fiyat|ciro|bedel|price|amount|₺/;
const NAME = /ürün|urun|^ad$|^adı$|isim|name|product|menü kalemi|kalem/;
const DATE = /tarih|date|gün|gun/;

/** Sayfa satırlarından (ilk satırlardan biri başlık) ürün–adet listesini çıkarır, ürün adlarına göre eşler */
export function parseSalesRows(rows: unknown[][], products: { id: string; name: string }[]): SalesSheetResult {
  let nameCol = -1, qtyCol = -1, dateCol = -1, start = 0;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const r = (rows[i] ?? []).map((c) => normName(String(c ?? '')));
    let q = r.findIndex((c) => QTY.test(c) && !MONEY.test(c));
    if (q < 0) q = r.findIndex((c) => QTY2.test(c) && !MONEY.test(c));
    const n = r.findIndex((c, k) => k !== q && NAME.test(c));
    if (q >= 0 && n >= 0) { qtyCol = q; nameCol = n; dateCol = r.findIndex((c, k) => k !== q && k !== n && DATE.test(c)); start = i + 1; break; }
  }
  // başlık yoksa: ilk sütun ad, ilk sayısal sütun adet
  if (nameCol < 0) {
    nameCol = 0;
    const sample = rows.find((r) => r?.slice(1).some((c) => num(c) !== null));
    qtyCol = sample ? sample.findIndex((c, k) => k > 0 && num(c) !== null) : 1;
  }
  const byName = new Map(products.map((p) => [normName(p.name), p.id]));
  const matched = new Map<string, number>();
  const unmatched = new Map<string, { name: string; qty: number }>();
  const dates = new Set<string>();
  let read = 0;
  for (const r of rows.slice(start)) {
    const name = String(r?.[nameCol] ?? '').trim();
    const qty = num(r?.[qtyCol]);
    if (!name || qty === null || qty <= 0) continue;
    read++;
    if (dateCol >= 0) { const d = isoDate(r?.[dateCol]); if (d) dates.add(d); }
    const id = byName.get(normName(name));
    if (id) matched.set(id, (matched.get(id) ?? 0) + qty);
    else {
      const k = normName(name);
      const ex = unmatched.get(k);
      unmatched.set(k, { name: ex?.name ?? name, qty: (ex?.qty ?? 0) + qty });
    }
  }
  return {
    matched: [...matched].map(([productId, qty]) => ({ productId, qty })),
    unmatched: [...unmatched.values()],
    dates: [...dates].sort(),
    read,
  };
}

export async function readSalesSheet(file: File, products: { id: string; name: string }[]): Promise<SalesSheetResult> {
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return parseSalesRows(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, raw: true }), products);
}

/** Menüdeki ürünlerle dolu, adet sütunu boş şablon */
export function downloadSalesTemplate(items: { category: string; name: string }[]) {
  const ws = XLSX.utils.json_to_sheet(items.map((i) => ({ Kategori: i.category, 'Ürün': i.name, Adet: null })), { header: ['Kategori', 'Ürün', 'Adet'] });
  ws['!cols'] = [{ wch: 22 }, { wch: 40 }, { wch: 10 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Satış');
  void saveWorkbook(wb, `Satış girişi şablonu ${today()}.xlsx`);
}
