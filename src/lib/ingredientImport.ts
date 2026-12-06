import * as XLSX from 'xlsx';
import { saveWorkbook } from './download';
import { normName, num } from './salesImport';
import type { Ingredient, Unit } from '../types';

/**
 * Hammaddeler sayfasında Excel'den toplu hammadde ekleme / güncelleme.
 * Sütunlar başlıktan tanınır: Hammadde (zorunlu), Grup, Birim, Paket miktarı, Paket fiyatı, KDV, Fire, Tedarikçi, Barkod, Not.
 */

export interface IngredientImportRow {
  /** dosyadaki satır numarası (1'den) */
  line: number;
  name: string;
  group: string | null;
  unit: Unit;
  packageSize: number;
  packagePrice: number | null;
  vatPct: number | null;
  wastePct: number | null;
  supplier: string | null;
  barcodes: string[];
  notes: string | null;
  /** aynı adlı mevcut hammadde (varsa güncellenir) */
  existingId: string | null;
  /** satır alınamıyorsa nedeni */
  error: string | null;
}

const COLS = {
  name: /hammadde|malzeme|ürün|urun|^ad$|^adi$|^adı$|isim|kalem|name|product|item/,
  group: /grup|kategori|group|category/,
  unit: /birim|unit|ölçü|olcu/,
  size: /paket (miktar|boyut|içeri|iceri|büyüklü|buyuklu)|paket$|^paket |miktar|içerik|icerik|gramaj|hacim|size/,
  price: /fiyat|price|tutar|maliyet/,
  vat: /kdv|vat|vergi/,
  waste: /fire|waste/,
  supplier: /tedarik|supplier|firma|satıcı|satici/,
  barcode: /barkod|barcode|ean|kod/,
  notes: /not|açıklama|aciklama|note/,
} as const;
type Col = keyof typeof COLS;

/** Birim yazısı → (hammadde birimi, temel birime çarpan) */
export function parseUnit(text: string): { unit: Unit; factor: number } | null {
  const u = normName(text).replace(/[.\s]/g, '');
  if (!u) return null;
  if (/^(kg|kilo|kilogram)$/.test(u)) return { unit: 'g', factor: 1000 };
  if (/^(g|gr|gram)$/.test(u)) return { unit: 'g', factor: 1 };
  if (/^(l|lt|litre|liter)$/.test(u)) return { unit: 'ml', factor: 1000 };
  if (/^(ml|mililitre)$/.test(u)) return { unit: 'ml', factor: 1 };
  if (u === 'cl') return { unit: 'ml', factor: 10 };
  if (/^(adet|ad|pcs|tane|ade)$/.test(u)) return { unit: 'adet', factor: 1 };
  if (/^bag$|^bağ$/.test(u)) return { unit: 'bağ', factor: 1 };
  if (/^(porsiyon|prs|porsion)$/.test(u)) return { unit: 'porsiyon', factor: 1 };
  return null;
}

/** "25 kg", "1,5 lt", 500 gibi paket miktarı; birim yazılıysa o da döner */
function parseSize(v: unknown): { size: number | null; unit: string } {
  if (typeof v === 'number') return { size: v, unit: '' };
  const s = String(v ?? '').trim();
  const m = /^([\d.,]+)\s*([^\d\s].*)?$/.exec(s);
  if (!m) return { size: num(s), unit: '' };
  return { size: num(m[1]), unit: (m[2] ?? '').trim() };
}

/** "%8", "8", 0.08 → 8 */
function percent(v: unknown): number | null {
  const n = num(v);
  if (n === null) return null;
  return typeof v === 'number' && n > 0 && n < 1 ? Math.round(n * 10000) / 100 : n;
}

export function parseIngredientRows(rows: unknown[][], ingredients: Ingredient[]): IngredientImportRow[] {
  const col: Record<Col, number> = { name: -1, group: -1, unit: -1, size: -1, price: -1, vat: -1, waste: -1, supplier: -1, barcode: -1, notes: -1 };
  let start = 0;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const r = (rows[i] ?? []).map((c) => normName(String(c ?? '')));
    const used = new Set<number>();
    const find = (re: RegExp, not?: RegExp) => {
      const k = r.findIndex((c, j) => c && !used.has(j) && re.test(c) && !(not && not.test(c)));
      if (k >= 0) used.add(k);
      return k;
    };
    // sıra önemli: özel başlıklar genel olanlardan önce
    const price = find(COLS.price);
    const vat = find(COLS.vat);
    const waste = find(COLS.waste);
    const barcode = find(COLS.barcode);
    const supplier = find(COLS.supplier);
    const group = find(COLS.group);
    const unit = find(COLS.unit);
    const size = find(COLS.size);
    const name = find(COLS.name);
    const notes = find(COLS.notes);
    if (name >= 0) {
      Object.assign(col, { name, group, unit, size, price, vat, waste, supplier, barcode, notes });
      start = i + 1;
      break;
    }
  }
  if (col.name < 0) col.name = 0; // başlık yoksa ilk sütun ad

  const byName = new Map(ingredients.map((i) => [normName(i.name), i.id]));
  const cell = (r: unknown[], c: Col) => (col[c] >= 0 ? r?.[col[c]] : undefined);
  const text = (r: unknown[], c: Col) => { const v = String(cell(r, c) ?? '').trim(); return v || null; };
  const out: IngredientImportRow[] = [];
  const seen = new Map<string, number>();

  rows.slice(start).forEach((r, k) => {
    const name = String(cell(r, 'name') ?? '').replace(/\s+/g, ' ').trim();
    if (!name) return;
    const sz = parseSize(cell(r, 'size'));
    const unitText = text(r, 'unit') ?? sz.unit;
    const pu = parseUnit(unitText);
    let error: string | null = null;
    if (unitText && !pu) error = `Birim tanınmadı: "${unitText}" (g, kg, ml, lt, adet, bağ, porsiyon)`;
    const unit: Unit = pu?.unit ?? 'adet';
    // birim sütunu "kg", paket miktarı "500 g" gibi farklıysa paket miktarındaki birim esas alınır
    const sizeUnit = sz.unit ? parseUnit(sz.unit) : null;
    const factor = sizeUnit && sizeUnit.unit === unit ? sizeUnit.factor : pu?.factor ?? 1;
    const size = sz.size !== null && sz.size > 0 ? Math.round(sz.size * factor * 1000) / 1000 : (pu?.factor ?? 1);
    if (sz.size !== null && sz.size <= 0) error ??= 'Paket miktarı sıfırdan büyük olmalı';
    const price = num(cell(r, 'price'));
    if (price !== null && price < 0) error ??= 'Fiyat negatif olamaz';
    const row: IngredientImportRow = {
      line: start + k + 1, name, group: text(r, 'group'), unit, packageSize: size,
      packagePrice: price, vatPct: percent(cell(r, 'vat')), wastePct: percent(cell(r, 'waste')),
      supplier: text(r, 'supplier'),
      barcodes: (text(r, 'barcode') ?? '').split(/[,;\s]+/).filter(Boolean),
      notes: text(r, 'notes'), existingId: byName.get(normName(name)) ?? null, error,
    };
    // dosyada aynı ad iki kez varsa sonraki geçerli
    const key = normName(name);
    const prev = seen.get(key);
    if (prev !== undefined) out[prev] = row;
    else { seen.set(key, out.length); out.push(row); }
  });
  return out;
}

export async function readIngredientSheet(file: File, ingredients: Ingredient[]): Promise<IngredientImportRow[]> {
  const wb = XLSX.read(await file.arrayBuffer());
  const ws = wb.Sheets[wb.SheetNames[0]];
  return parseIngredientRows(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, raw: true }), ingredients);
}

const HEADER = ['Grup', 'Hammadde', 'Birim', 'Paket miktarı', 'Paket fiyatı (KDV hariç)', 'KDV %', 'Fire %', 'Tedarikçi', 'Barkod', 'Not'];

/** Mevcut hammaddelerle (yoksa örnek satırlarla) dolu şablon */
export function downloadIngredientTemplate(ingredients: Ingredient[], defaultVat: number) {
  const show = (i: Ingredient) =>
    i.unit === 'g' && i.packageSize >= 1000 ? [i.packageSize / 1000, 'kg'] : i.unit === 'ml' && i.packageSize >= 1000 ? [i.packageSize / 1000, 'lt'] : [i.packageSize, i.unit];
  const rows = ingredients.length
    ? [...ingredients].sort((a, b) => a.group.localeCompare(b.group, 'tr') || a.name.localeCompare(b.name, 'tr')).map((i) => {
      const [size, unit] = show(i);
      return [i.group, i.name, unit, size, i.packagePrice, i.vatPct, i.wastePct, i.supplier, (i.barcodes ?? []).join(', '), i.notes];
    })
    : [
      ['Un ve Hamur', 'Pizza unu', 'kg', 25, 750, defaultVat, 0, 'Örnek Tedarikçi', '', ''],
      ['Peynir', 'Mozzarella', 'kg', 2, 520, defaultVat, 2, '', '', ''],
      ['Sos', 'Domates sosu', 'lt', 5, 300, defaultVat, 0, '', '', ''],
      ['Ambalaj', 'Pizza kutusu (32 cm)', 'adet', 100, 900, 20, 0, '', '', ''],
    ];
  const ws = XLSX.utils.aoa_to_sheet([HEADER, ...rows]);
  ws['!cols'] = [18, 36, 8, 13, 22, 7, 7, 20, 18, 24].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Hammaddeler');
  void saveWorkbook(wb, 'Hammadde şablonu.xlsx');
}
