// @ts-nocheck — sunucunun JS modülünü içe aktarır
import { describe, expect, it } from 'vitest';
import seed from '../data/seed.json';
import { CostEngine, affectedProducts as clientAffected, analyze, productListings } from './calc';
import { DEFAULT_SETTINGS } from '../store';
import { affectedProducts, createEngine, productFoodCosts } from '../../server/costing.js';

const data = { ...seed, settings: { ...DEFAULT_SETTINGS, ...(seed.settings ?? {}) } };

describe('sunucu maliyet hesabı istemciyle aynı', () => {
  it('tüm ürün ve ara reçete maliyetleri', () => {
    const a = new CostEngine(data);
    const b = createEngine(data);
    for (const p of data.products) expect(b.productCost(p.id)).toBeCloseTo(a.productCost(p.id), 6);
    for (const s of data.subRecipes) expect(b.subUnitCost(s.id)).toBeCloseTo(a.subUnitCost(s.id), 6);
  });
  it('food cost %', () => {
    const e = new CostEngine(data);
    const fc = productFoodCosts(data);
    expect(fc.size).toBeGreaterThan(10);
    for (const [id, x] of fc) {
      const l = productListings(data, id)[0];
      const want = analyze(e.productCost(id), l.item.price, data.settings).foodCostPct;
      if (want === null) expect(x.foodCostPct).toBeNull(); else expect(x.foodCostPct).toBeCloseTo(want, 6);
    }
  });
  it('etkilenen ürünler', () => {
    const ids = new Set(data.ingredients.slice(0, 5).map((i) => i.id));
    expect([...affectedProducts(data, ids)].sort()).toEqual([...clientAffected(data, ids)].sort());
  });
});
