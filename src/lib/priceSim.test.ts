import { describe, expect, it } from 'vitest';
import seed from '../data/seed.json';
import { analyze, type MenuRow } from './calc';
import { rulePct, simulatePrices, type PriceRule } from './priceSim';
import type { AppData, MenuItem, Settings } from '../types';

const s: Settings = { ...(seed as unknown as AppData).settings, priceIncludesVat: false, roundTo: 5, categoryTargets: {} };
const row = (productId: string, categoryName: string, cost: number, price: number | null): MenuRow => ({
  categoryId: categoryName, categoryName, item: { productId, price } as MenuItem, product: undefined, a: analyze(cost, price, s), hidden: null,
});
const rules: PriceRule[] = [
  { key: '1', kind: 'all', ref: '', pct: 10 },
  { key: '2', kind: 'category', ref: 'Pizza', pct: 10 },
  { key: '3', kind: 'product', ref: 'x', pct: -50 },
];

describe('satış fiyatı simülasyonu', () => {
  it('kurallar bileşik uygulanır', () => {
    expect(rulePct(rules, row('a', 'Pizza', 0, 100))).toBeCloseTo(21);
    expect(rulePct(rules, row('b', 'İçecek', 0, 100))).toBeCloseTo(10);
    expect(rulePct([], row('b', 'İçecek', 0, 100))).toBeNull();
  });

  it('yuvarlama, elle fiyat, fiyatsız ürün ve aylık kâr', () => {
    const rows = [row('a', 'Pizza', 30, 100), row('b', 'İçecek', 10, 50), row('c', 'İçecek', 5, null)];
    const r = simulatePrices(rows, rules.slice(0, 2), { b: 60 }, s, { a: 10, b: 20 }, -10);
    const [a, b, c] = r.lines;
    expect(a.newPrice).toBe(125); // 121 → 5'e yukarı yuvarlanır
    expect(a.changed).toBe(true);
    expect(a.b.foodCostPct).toBeCloseTo(24);
    expect(b.manual).toBe(true);
    expect(b.newPrice).toBe(60);
    expect(b.pct).toBeCloseTo(20);
    expect(c.newPrice).toBeNull();
    expect(c.changed).toBe(false);
    // kâr: a 10×70 → 9×95, b 20×40 → 18×50
    expect(r.profitNow).toBeCloseTo(700 + 800);
    expect(r.profitNew).toBeCloseTo(855 + 900);
    expect(r.revenueNew).toBeCloseTo(9 * 125 + 18 * 60);
    expect(r.hasSales).toBe(true);
  });
});
