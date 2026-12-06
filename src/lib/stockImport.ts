import * as XLSX from 'xlsx';
import { saveWorkbook } from './download';
import { today } from './format';
import { inputUnits } from './stock';
import { isoDate, normName, num } from './salesImport';
import type { Ingredient } from '../types';

/**
 * Stok sayfasında (mal girişi / fire) Excel'den toplu yükleme: hammadde adı (veya barkod) + miktar,
 * isteğe bağlı birim, paket fiyatı ve tarih.
 */

export interface StockLine { ingredientId: string; qty: number; unitIdx: number; price: number | null }
export interface StockUnmatched { name: string; qty: number; unit: string; price: number | null }
export interface StockSheetResult {
  matched: StockLine[];
  unmatched: StockUnmatched[];
  /** dosyadaki farklı tarihler (tarih sütunu yoksa boş) */
  dates: string[];
  /** okunan satır sayısı (miktar > 0) */
  read: number;
}

const NAME = /hammadde|malzeme|ürün|urun|^ad$|^adi$|isim|kalem|name|product|item/;
const QTY = /miktar|adet|qty|quantity|giren|gelen/;
const UNIT = /birim|unit|ölçü|olcu/;
const PRICE = /fiyat|price|tutar/;
const CODE = /barkod|barcode|kod|code|ean/;
const DATE = /tarih|date/;

/** Excel'deki birim yazısı → temel birime çarpan (hammaddenin biriminde); bilinmiyorsa null */
function unitFactor(text: string, ing: Ingredient): number | null {
  const u = normName(text).replace(/[.\s]/g, '');
  if (!u) return null;
  if (/^(paket|pk|pkt|koli|kutu|kasa|cuval|çuval|bidon|teneke)/.test(u)) return ing.packageSize || 1;
  if (ing.unit === 'g') {
    if (/^(kg|kilo|kilogram)/.test(u)) return 1000;
    if (/^(g|gr|gram)$/.test(u)) return 1;
  }
  if (ing.unit === 'ml') {
    if (/^(l|lt|litre|liter)$/.test(u)) return 1000;
    if (/^(ml|mililitre)$/.test(u)) return 1;
    if (u === 'cl') return 10;
  }
  if (normName(ing.unit) === u || (/^(adet|ad|pcs|tane)$/.test(u) && !['g', 'ml'].includes(ing.unit))) return 1;
  return null;
}

/** Birim yazısına göre ekrandaki birim seçimi; seçeneklerde yoksa miktar temel birime çevrilir */
export function toLine(ing: Ingredient, qty: number, unitText: string, price: number | null): StockLine {
  const units = inputUnits(ing);
  const f = unitFactor(unitText, ing);
  if (f === null) return { ingredientId: ing.id, qty, unitIdx: 0, price: price ?? ing.packagePrice };
  const idx = units.findIndex((x) => Math.abs(x.factor - f) < 1e-9);
  if (idx >= 0) return { ingredientId: ing.id, qty, unitIdx: idx, price: price ?? ing.packagePrice };
  const base = Math.max(0, units.findIndex((x) => x.factor === 1));
  return { ingredientId: ing.id, qty: Math.round(qty * f * 1000) / 1000, unitIdx: base, price: price ?? ing.packagePrice };
}

/** Sayfa satırlarından (ilk satırlardan biri başlık) hammadde–miktar listesini çıkarır, ad veya barkodla eşler */
export function parseStockRows(rows: unknown[][], ingredients: Ingredient[]): StockSheetResult {
  let nameCol = -1, qtyCol = -1, unitCol = -1, priceCol = -1, codeCol = -1, dateCol = -1, start = 0;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const r = (rows[i] ?? []).map((c) => normName(String(c ?? '')));
    const q = r.findIndex((c) => QTY.test(c) && !PRICE.test(c));
    const n = r.findIndex((c, k) => k !== q && NAME.test(c) && !CODE.test(c));
    if (q >= 0 && n >= 0) {
      qtyCol = q; nameCol = n; start = i + 1;
      const free = (k: number) => k !== q && k !== n;
      unitCol = r.findIndex((c, k) => free(k) && UNIT.test(c) && !PRICE.test(c));
      priceCol = r.findIndex((c, k) => free(k) && k !== unitCol && PRICE.test(c));
      codeCol = r.findIndex((c, k) => free(k) && CODE.test(c));
      dateCol = r.findIndex((c, k) => free(k) && DATE.test(c));
      break;
    }
  }
  // başlık yoksa: ilk sütun ad, ilk sayısal sütun miktar
  if (nameCol < 0) {
    nameCol = 0;
    const sample = rows.find((r) => r?.slice(1).some((c) => num(c) !== null));
    qtyCol = sample ? sample.findIndex((c, k) => k > 0 && num(c) !== null) : 1;
  }
  const byName = new Map(ingredients.map((i) => [normName(i.name), i]));
  const byCode = new Map(ingredients.flatMap((i) => (i.barcodes ?? []).map((b) => [b.replace(/\s/g, ''), i] as const)));
  const matched: StockLine[] = [];
  const unmatched: StockUnmatched[] = [];
  const dates = new Set<string>();
  let read = 0;
  for (const r of rows.slice(start)) {
    const name = String(r?.[nameCol] ?? '').trim();
    const qty = num(r?.[qtyCol]);
    if (!name || qty === null || qty <= 0) continue;
    read++;
    if (dateCol >= 0) { const d = isoDate(r?.[dateCol]); if (d) dates.add(d); }
    const unit = unitCol >= 0 ? String(r?.[unitCol] ?? '').trim() : '';
    const price = priceCol >= 0 ? num(r?.[priceCol]) : null;
    const code = codeCol >= 0 ? String(r?.[codeCol] ?? '').replace(/\s/g, '') : '';
    const ing = (code && byCode.get(code)) || byName.get(normName(name));
    if (ing) matched.push(toLine(ing, qty, unit, price));
    else unmatched.push({ name, qty, unit, price });
  }
  return { matched, unmatched, dates: [...dates].sort(), read };
}

export async function readStockSheet(file: File, ingredients: Ingredient[]): Promise<StockSheetResult> {
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return parseStockRows(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, raw: true }), ingredients);
}

/** Hammaddelerle dolu, miktar sütunu boş şablon (mal girişinde güncel paket fiyatıyla) */
export function downloadStockTemplate(ingredients: Ingredient[], purchase: boolean) {
  const list = [...ingredients].sort((a, b) => a.group.localeCompare(b.group, 'tr') || a.name.localeCompare(b.name, 'tr'));
  const header = purchase ? ['Grup', 'Hammadde', 'Miktar', 'Birim', 'Paket fiyatı'] : ['Grup', 'Hammadde', 'Miktar', 'Birim'];
  const ws = XLSX.utils.json_to_sheet(list.map((i) => ({
    Grup: i.group, Hammadde: i.name, Miktar: null, Birim: inputUnits(i)[0]?.label.split(' ')[0] ?? i.unit,
    ...(purchase ? { 'Paket fiyatı': i.packagePrice } : {}),
  })), { header });
  ws['!cols'] = [{ wch: 18 }, { wch: 40 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, purchase ? 'Mal girişi' : 'Fire');
  void saveWorkbook(wb, `${purchase ? 'Mal girişi' : 'Fire'} şablonu ${today()}.xlsx`);
}
