import type { CostEngine } from './calc';
import type { Ingredient, RecipeLine } from '../types';
import { qty as fmtQ } from './format';

/**
 * Bir üründen `qty` porsiyon satıldığında tüketilen hammaddeleri (temel birimde) hesaplar.
 * Ara reçeteler ve ürün içinde kullanılan ürünler en alttaki hammaddelere kadar açılır.
 * Verim %90 ise brüt ihtiyaç = net / 0,9 (fire dahil tüketim).
 */
export function consumptionOf(engine: CostEngine, productId: string, qty: number, acc = new Map<string, number>()) {
  walkProduct(engine, productId, qty, acc, 0);
  return acc;
}

function gross(l: RecipeLine) {
  return l.qty / ((l.yieldPct || 100) / 100);
}

/**
 * subs verilirse "stokta takip edilen" ara reçeteler ara reçete stoğundan (çıkış biriminde) düşülmek üzere subs'a yazılır.
 * Hammaddeleri varsayılan olarak üretim kaydı düşer; deductAt = 'sale' ise satışta da açılır (hammaddeler satılan oranla düşer).
 */
function walkLines(engine: CostEngine, lines: RecipeLine[], factor: number, acc: Map<string, number>, depth: number, subs?: Map<string, number>) {
  if (depth > 25) return; // döngü koruması
  for (const l of lines) {
    if (l.type === 'fixed' || !l.refId) continue;
    const need = gross(l) * factor;
    if (!need) continue;
    if (l.type === 'ingredient') {
      if (engine.ingredient(l.refId)) acc.set(l.refId, (acc.get(l.refId) ?? 0) + need);
    } else if (l.type === 'sub') {
      const s = engine.sub(l.refId);
      if (s && subs && s.stockTracked) {
        subs.set(s.id, (subs.get(s.id) ?? 0) + need);
        if (s.deductAt === 'sale' && s.yieldQty) walkLines(engine, s.lines, need / s.yieldQty, acc, depth + 1, subs);
      } else if (s && s.yieldQty) walkLines(engine, s.lines, need / s.yieldQty, acc, depth + 1, subs);
    } else if (l.type === 'product') {
      walkProduct(engine, l.refId, need, acc, depth + 1, subs);
    }
  }
}

function walkProduct(engine: CostEngine, productId: string, qty: number, acc: Map<string, number>, depth: number, subs?: Map<string, number>) {
  const p = engine.product(productId);
  if (!p) return;
  walkLines(engine, p.lines, qty / (p.portions || 1), acc, depth, subs);
}

/** Birden çok ürün satırının toplam tüketimi (hammaddeler tamamen açılır) */
export function consumptionOfItems(engine: CostEngine, items: { productId: string; qty: number }[]) {
  const acc = new Map<string, number>();
  for (const it of items) if (it.qty > 0) walkProduct(engine, it.productId, it.qty, acc, 0);
  return acc;
}

/** Satışta stoktan düşülecekler: hammaddeler + stokta takip edilen ara reçeteler */
export function stockConsumptionOfItems(engine: CostEngine, items: { productId: string; qty: number }[], toppings: { line: RecipeLine; qty: number }[] = []) {
  const ingredients = new Map<string, number>();
  const subs = new Map<string, number>();
  for (const it of items) if (it.qty > 0) walkProduct(engine, it.productId, it.qty, ingredients, 0, subs);
  // ilave toppingler: topping satırı (hammadde / ara reçete / ürün) adet kadar düşülür
  for (const t of toppings) if (t.qty > 0) walkLines(engine, [t.line], t.qty, ingredients, 0, subs);
  return { ingredients, subs };
}

/**
 * Bir ara reçeteden `qty` (çıkış biriminde) üretmek için stoktan düşülecek hammaddeler ve takip edilen iç ara reçeteler.
 * Hammaddeleri satışta düşen ara reçetenin üretimi yalnızca kendi stoğunu artırır (boş döner).
 */
export function productionConsumption(engine: CostEngine, subId: string, qty: number) {
  const ingredients = new Map<string, number>();
  const subs = new Map<string, number>();
  const s = engine.sub(subId);
  if (s && s.yieldQty && s.deductAt !== 'sale') walkLines(engine, s.lines, qty / s.yieldQty, ingredients, 1, subs);
  return { ingredients, subs };
}

const r6 = (q: number) => Math.round(q * 1e6) / 1e6;
export const toIngList = (m: Map<string, number>) => [...m.entries()].filter(([, q]) => q > 0).map(([ingredientId, q]) => ({ ingredientId, qty: r6(q) }));
export const toSubList = (m: Map<string, number>) => [...m.entries()].filter(([, q]) => q > 0).map(([subRecipeId, q]) => ({ subRecipeId, qty: r6(q) }));

/** Temel birimdeki miktarı okunur biçimde gösterir (g → kg, ml → lt) */
export function fmtStock(v: number | null | undefined, unit: string) {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (unit === 'g' && a >= 1000) return `${fmtQ(Math.round(v / 10) / 100)} kg`;
  if (unit === 'ml' && a >= 1000) return `${fmtQ(Math.round(v / 10) / 100)} lt`;
  return `${fmtQ(Math.round(v * 100) / 100)} ${unit}`;
}

/** Miktar girişinde seçilebilecek birimler ve temel birime çarpanları */
export function inputUnits(ing: Ingredient): { label: string; factor: number }[] {
  const out: { label: string; factor: number }[] = [];
  if (ing.unit === 'g') out.push({ label: 'kg', factor: 1000 }, { label: 'g', factor: 1 });
  else if (ing.unit === 'ml') out.push({ label: 'lt', factor: 1000 }, { label: 'ml', factor: 1 });
  else out.push({ label: ing.unit, factor: 1 });
  if (ing.packageSize && ing.packageSize !== 1 && ing.packageSize !== 1000) out.unshift({ label: `paket (${fmtStock(ing.packageSize, ing.unit)})`, factor: ing.packageSize });
  return out;
}

/**
 * Stokta takip edilmeyen ara reçetenin firesi: `qty` (çıkış biriminde) için reçetedeki hammaddeler (temel birimde).
 * Takip edilen ara reçetenin firesi hazırlık stoğundan düşer; bu fonksiyon kullanılmaz.
 */
export function subConsumptionOf(engine: CostEngine, subId: string, qty: number) {
  const acc = new Map<string, number>();
  const s = engine.sub(subId);
  if (s && s.yieldQty) walkLines(engine, s.lines, qty / s.yieldQty, acc, 1);
  return acc;
}
