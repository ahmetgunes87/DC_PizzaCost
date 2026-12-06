import * as XLSX from 'xlsx';
import { saveWorkbook } from './download';
import type { AppData } from '../types';
import { CostEngine, analyze, grossPackagePrice, menuRows } from './calc';
import { today } from './format';
import { ALLERGEN_LABEL, productNutrition } from './nutrition';

const r2 = (v: number | null | undefined) => (v === null || v === undefined || !isFinite(v) ? null : Math.round(v * 100) / 100);

function sheet(rows: Record<string, unknown>[], widths?: number[]) {
  const ws = XLSX.utils.json_to_sheet(rows);
  if (widths) ws['!cols'] = widths.map((w) => ({ wch: w }));
  return ws;
}

function menuSheetRows(data: AppData, engine: CostEngine, menuId: string) {
  return menuRows(data, engine, menuId).map((r) => {
    const n = r.product ? productNutrition(engine, r.product.id) : null;
    return {
    Kategori: r.categoryName,
    'Ürün': r.product?.name ?? '',
    Maliyet: r2(r.a.cost),
    'Tavsiye Fiyat': r2(r.a.recommended),
    'Eski Fiyat': r2(r.a.oldPrice),
    'Satış Fiyatı': r2(r.a.price),
    'Food Cost %': r2(r.a.foodCostPct),
    'Kâr Oranı %': r2(r.a.marginPct),
    'Brüt Kâr': r2(r.a.profit),
    Alerjenler: n ? n.allergens.map((a) => ALLERGEN_LABEL[a]).join(', ') + (n.unknownAllergens.length ? ' (eksik bilgi)' : '') : '',
    'Kalori (kcal/porsiyon)': n && n.ingredients && n.missingNutrition.length < n.ingredients ? Math.round(n.nutrition.kcal ?? 0) : null,
    };
  });
}

export function exportMenuXlsx(data: AppData, menuId: string) {
  const engine = new CostEngine(data);
  const menu = data.menus.find((m) => m.id === menuId);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(menuSheetRows(data, engine, menuId), [16, 30, 10, 12, 10, 12, 12, 12, 10, 30, 12]), (menu?.name ?? 'Menü').slice(0, 31));
  void saveWorkbook(wb, `${menu?.name ?? 'menu'} fiyat listesi ${today()}.xlsx`);
}

/** Tüm veriyi Excel'e döker: hammaddeler, ara reçeteler, ürün reçeteleri, menüler, toppingler */
export function exportAllXlsx(data: AppData) {
  const e = new CostEngine(data);
  const wb = XLSX.utils.book_new();
  const s = data.settings;

  XLSX.utils.book_append_sheet(wb, sheet(data.ingredients.map((i) => ({
    'Hammadde': i.name, Grup: i.group, Birim: i.unit, 'Paket Miktarı': i.packageSize, 'Paket Fiyatı (KDV hariç)': i.packagePrice,
    'KDV %': i.vatPct, 'Fire %': i.wastePct, 'Paket Fiyatı (KDV+fire)': r2(grossPackagePrice(i)),
    'Birim Maliyet': Math.round(e.ingredientUnitCost(i.id) * 1e6) / 1e6, Tedarikçi: i.supplier, 'Güncelleme': i.updatedAt,
    Alerjenler: Array.isArray(i.allergens) ? (i.allergens.length ? i.allergens.map((a) => ALLERGEN_LABEL[a]).join(', ') : 'Yok') : '',
    'kcal (100 g/ml)': i.nutrition?.kcal ?? null, 'Protein': i.nutrition?.protein ?? null, 'Yağ': i.nutrition?.fat ?? null, 'Karbonhidrat': i.nutrition?.carbs ?? null,
  })), [30, 20, 7, 12, 14, 7, 7, 14, 12, 14, 12, 28, 10, 8, 8, 10]), 'Hammaddeler');

  const subRows: Record<string, unknown>[] = [];
  data.subRecipes.forEach((sr) => {
    sr.lines.forEach((l) => subRows.push({
      'Ara Reçete': sr.name, 'Çıkan': `${sr.yieldQty} ${sr.yieldUnit}`, Kalem: e.lineRefName(l), 'Satır Adı': l.label,
      Miktar: l.type === 'fixed' ? null : l.qty, Birim: e.lineUnit(l), 'Verim %': l.type === 'fixed' ? null : l.yieldPct, Maliyet: r2(e.lineCost(l)),
    }));
    subRows.push({ 'Ara Reçete': sr.name, Kalem: 'TOPLAM', Maliyet: r2(e.subTotalCost(sr.id)), 'Satır Adı': `Birim maliyet: ${e.subUnitCost(sr.id).toFixed(5)} ₺/${sr.yieldUnit}` });
  });
  XLSX.utils.book_append_sheet(wb, sheet(subRows, [24, 10, 28, 20, 9, 8, 8, 10]), 'Ara Reçeteler');

  const pRows: Record<string, unknown>[] = [];
  data.products.forEach((p) => {
    p.lines.forEach((l) => pRows.push({
      'Ürün': p.name, Kalem: e.lineRefName(l), 'Satır Adı': l.label, Miktar: l.type === 'fixed' ? null : l.qty, Birim: e.lineUnit(l),
      'Verim %': l.type === 'fixed' ? null : l.yieldPct, Maliyet: r2(e.lineCost(l)),
    }));
    pRows.push({ 'Ürün': p.name, Kalem: p.portions !== 1 ? `TOPLAM (/${p.portions} porsiyon)` : 'TOPLAM', Maliyet: r2(e.productCost(p.id)) });
  });
  XLSX.utils.book_append_sheet(wb, sheet(pRows, [26, 28, 20, 9, 8, 8, 10]), 'Ürün Reçeteleri');

  data.menus.forEach((m) => XLSX.utils.book_append_sheet(wb, sheet(menuSheetRows(data, e, m.id), [16, 30, 10, 12, 10, 12, 12, 12, 10, 30, 12]), `Menü - ${m.name}`.slice(0, 31)));

  XLSX.utils.book_append_sheet(wb, sheet(data.toppings.map((t) => {
    const cost = e.lineCost(t.line);
    const a = analyze(cost, t.price, s, { multiplier: s.toppingMultiplier });
    return { Topping: t.name, Gramaj: t.line.qty, Birim: e.lineUnit(t.line), Maliyet: r2(cost), 'Tavsiye Fiyat': r2(a.recommended), 'Satış Fiyatı': t.price, 'Food Cost %': r2(a.foodCostPct) };
  }), [22, 9, 7, 10, 12, 12, 12]), 'Toppingler');

  XLSX.utils.book_append_sheet(wb, sheet(data.supplierItems.map((it) => {
    const row: Record<string, unknown> = { 'Ürün': it.name };
    data.suppliers.forEach((sp) => (row[sp.name] = it.prices[sp.id] ?? null));
    const vals = Object.entries(it.prices);
    const best = vals.length ? vals.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
    row['En Ucuz'] = best ? best[1] : null;
    row['Firma'] = best ? data.suppliers.find((x) => x.id === best[0])?.name : null;
    return row;
  })), 'Tedarikçi Karşılaştırma');

  void saveWorkbook(wb, `Maliyet ${s.businessName} ${today()}.xlsx`);
}

export interface PriceImportRow {
  name: string;
  price: number;
}

/** İlk sayfada "ad" ve "fiyat" sütunlarını bulup fiyat listesini okur */
export async function readPriceList(file: File): Promise<PriceImportRow[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
  let nameCol = -1, priceCol = -1, start = 0;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const r = (rows[i] ?? []).map((c) => String(c ?? '').toLocaleLowerCase('tr'));
    const n = r.findIndex((c) => /ürün|urun|ad|hammadde|malzeme|name/.test(c));
    const p = r.findIndex((c) => /fiyat|price|tutar/.test(c));
    if (n >= 0 && p >= 0) { nameCol = n; priceCol = p; start = i + 1; break; }
  }
  if (nameCol < 0) { nameCol = 0; priceCol = 1; }
  const out: PriceImportRow[] = [];
  for (const r of rows.slice(start)) {
    const name = String(r?.[nameCol] ?? '').trim();
    const raw = r?.[priceCol];
    const price = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/\./g, '').replace(',', '.'));
    if (name && isFinite(price) && price > 0) out.push({ name, price });
  }
  return out;
}

export function downloadPriceTemplate(data: AppData) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(data.ingredients.map((i) => ({ 'Hammadde': i.name, 'Fiyat': i.packagePrice, 'Paket': `${i.packageSize} ${i.unit}` })), [32, 12, 14]), 'Fiyat Listesi');
  void saveWorkbook(wb, `Hammadde fiyat listesi ${today()}.xlsx`);
}

export interface SheetSpec {
  name: string;
  rows: Record<string, unknown>[];
}

/** Verilen sayfaları tek Excel dosyasına yazar. Boş sayfalar "Kayıt yok" satırıyla eklenir. */
export function exportSheetsXlsx(fileBase: string, sheets: SheetSpec[]) {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const s of sheets) {
    const rows = s.rows.length ? s.rows : [{ Bilgi: 'Kayıt yok' }];
    const ws = XLSX.utils.json_to_sheet(rows);
    // sütun genişliklerini içeriğe göre ayarla
    const keys = Object.keys(rows[0]);
    ws['!cols'] = keys.map((k) => ({ wch: Math.min(60, Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length)) + 2) }));
    let name = s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
    for (let i = 2; used.has(name); i++) name = `${s.name.slice(0, 28)} ${i}`;
    used.add(name);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  void saveWorkbook(wb, `${fileBase} ${today()}.xlsx`);
}
