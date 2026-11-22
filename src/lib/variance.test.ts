import { describe, expect, it } from 'vitest';
import { buildVariance, countPeriods, stockUnitValue } from './variance';
import type { Ingredient, VarianceRow } from '../types';

const ing = (id: string, packagePrice: number, packageSize: number, vatPct = 0) =>
  ({ id, name: id, group: '', unit: 'g', packagePrice, packageSize, vatPct, wastePct: 50 }) as unknown as Ingredient;
const row = (p: Partial<VarianceRow> & { ingredientId: string }): VarianceRow => ({
  opening: 0, closing: 0, purchased: 0, adjusted: 0, sold: 0, wasted: 0, unexplained: 0, counted: true, countedBefore: true, lastCount: null, ...p,
});

describe('varyans', () => {
  it('stok değeri KDV dahil, fire payı hariç', () => {
    expect(stockUnitValue(ing('a', 100, 1000, 10))).toBeCloseTo(0.11);
  });

  it('gerçek = açılış + giriş − kapanış; kayıp = gerçek − teorik − fire', () => {
    // açılış 1000 g, giriş 5000 g, kapanış 1500 g → gerçek 4500; satış 4000, fire 200 → açıklanamayan 300
    const s = buildVariance([
      row({ ingredientId: 'peynir', opening: 1000, purchased: 5000, closing: 1500, sold: 4000, wasted: 200, unexplained: 300 }),
      row({ ingredientId: 'un', opening: 0, purchased: 1000, closing: 600, sold: 500, unexplained: -100 }),
      row({ ingredientId: 'domates', sold: 999, counted: false }),
    ], [ing('peynir', 500, 1000), ing('un', 20, 1000), ing('domates', 40, 1000)]);
    const p = s.lines[0];
    expect(p.ing.id).toBe('peynir');
    expect(p.actual).toBe(4500);
    expect(p.actual - p.sold - p.wasted).toBe(p.unexplained);
    expect(p.lossValue).toBeCloseTo(150);
    expect(p.lossPct).toBeCloseTo(7.5);
    expect(s.counted).toBe(2);
    expect(s.loss).toBeCloseTo(150 - 2);
    expect(s.surplus).toBeCloseTo(2);
    expect(s.theoretical).toBeCloseTo(2000 + 10); // sayılmayan domates toplamlara katılmaz
    expect(s.lines[2].ing.id).toBe('domates');
  });

  it('sayım dönemleri', () => {
    expect(countPeriods(['2026-11-20', '2026-11-01', '2026-11-10', '2026-11-10'])).toEqual([['2026-11-01', '2026-11-10'], ['2026-11-10', '2026-11-20']]);
    expect(countPeriods(['2026-11-01'])).toEqual([]);
  });
});
