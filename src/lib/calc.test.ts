import { describe, expect, it } from 'vitest';
import seed from '../data/seed.json';
import expected from '../../tools/expected_costs.json';
import { CostEngine, analyze, affectedProducts } from './calc';
import type { AppData } from '../types';

const data = seed as unknown as AppData;
const exp = expected as { products: Record<string, number>; subRecipes: Record<string, number>; toppings: Record<string, number> };

describe('maliyet motoru Excel dönüşümüyle birebir', () => {
  const e = new CostEngine(data);
  it('tüm ürün maliyetleri', () => {
    for (const [id, v] of Object.entries(exp.products)) expect(e.productCost(id)).toBeCloseTo(v, 4);
  });
  it('tüm ara reçete birim maliyetleri', () => {
    for (const [id, v] of Object.entries(exp.subRecipes)) expect(e.subUnitCost(id)).toBeCloseTo(v, 6);
  });
  it('tüm topping maliyetleri', () => {
    for (const t of data.toppings) expect(e.lineCost(t.line)).toBeCloseTo(exp.toppings[t.id], 4);
  });
  it('döngü yok', () => {
    data.products.forEach((p) => e.productCost(p.id));
    expect(e.cycles.size).toBe(0);
  });
});

describe('fiyat analizi', () => {
  it('Excel kâr oranı formülü (1 - maliyet/satış)', () => {
    const a = analyze(130.89, 830, data.settings);
    expect(a.marginPct!).toBeCloseTo(84.23, 2);
    expect(a.recommended).toBeCloseTo(431.94, 2);
  });
  it('KDV dahil fiyatta net üzerinden hesaplar', () => {
    const a = analyze(100, 1100, { ...data.settings, priceIncludesVat: true, salesVatPct: 10 });
    expect(a.foodCostPct!).toBeCloseTo(10, 6);
  });
  it('fiyat simülasyonu etkilenen ürünleri bulur', () => {
    const moz = data.ingredients.find((i) => i.name === 'Mozzerella Rende')!;
    const set = affectedProducts(data, new Set([moz.id]));
    expect(set.has('p1')).toBe(true); // Margarita
    const base = new CostEngine(data).productCost('p1');
    const sim = new CostEngine(data, { ingredientPrice: { [moz.id]: moz.packagePrice * 1.2 } }).productCost('p1');
    expect(sim).toBeGreaterThan(base);
  });
});
