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

function walkLines(engine: CostEngine, lines: RecipeLine[], factor: number, acc: Map<string, number>, depth: number) {
  if (depth > 25) return; // döngü koruması
  for (const l of lines) {
    if (l.type === 'fixed' || !l.refId) continue;
    const need = gross(l) * factor;
    if (!need) continue;
    if (l.type === 'ingredient') {
      if (engine.ingredient(l.refId)) acc.set(l.refId, (acc.get(l.refId) ?? 0) + need);
    } else if (l.type === 'sub') {
      const s = engine.sub(l.refId);
      if (s && s.yieldQty) walkLines(engine, s.lines, need / s.yieldQty, acc, depth + 1);
    } else if (l.type === 'product') {
      walkProduct(engine, l.refId, need, acc, depth + 1);
    }
  }
}

function walkProduct(engine: CostEngine, productId: string, qty: number, acc: Map<string, number>, depth: number) {
  const p = engine.product(productId);
  if (!p) return;
  walkLines(engine, p.lines, qty / (p.portions || 1), acc, depth);
}

/** Birden çok ürün satırının toplam tüketimi */
export function consumptionOfItems(engine: CostEngine, items: { productId: string; qty: number }[]) {
  const acc = new Map<string, number>();
  for (const it of items) if (it.qty > 0) walkProduct(engine, it.productId, it.qty, acc, 0);
  return acc;
}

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
