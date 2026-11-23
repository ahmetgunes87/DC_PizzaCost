import { describe, expect, it } from 'vitest';
import seed from '../data/seed.json';
import { CostEngine } from './calc';
import { basisFactor, productNutrition, subNutrition } from './nutrition';
import type { AppData, Ingredient } from '../types';

const base = seed as unknown as AppData;

/** Margarita (p1) reçetesindeki tüm hammaddelere alerjen/besin bilgisi verir: un → gluten, peynir → süt */
function withInfo(): AppData {
  const data: AppData = JSON.parse(JSON.stringify(base));
  const e = new CostEngine(data);
  const ids = new Set<string>();
  const walk = (lines: AppData['products'][number]['lines']) => lines.forEach((l) => {
    if (l.type === 'ingredient' && l.refId) ids.add(l.refId);
    if (l.type === 'sub' && l.refId) walk(e.sub(l.refId)?.lines ?? []);
    if (l.type === 'product' && l.refId) walk(e.product(l.refId)?.lines ?? []);
  });
  walk(data.products.find((p) => p.id === 'p1')!.lines);
  data.ingredients.forEach((i: Ingredient) => {
    if (!ids.has(i.id)) return;
    const n = i.name.toLocaleLowerCase('tr');
    i.allergens = /un\b|unu/.test(n) ? ['gluten'] : /mozz|peynir|parmesan/.test(n) ? ['milk'] : [];
    i.nutrition = { kcal: 100, protein: 1, fat: 1, carbs: 1 };
  });
  return data;
}

describe('alerjen ve besin değeri', () => {
  it('taban katsayısı: 100 g/ml veya 1 birim', () => {
    expect(basisFactor('g', 250)).toBe(2.5);
    expect(basisFactor('kg', 0.25)).toBe(2.5);
    expect(basisFactor('cl', 5)).toBe(0.5);
    expect(basisFactor('adet', 2)).toBe(2);
  });

  it('bilgi girilmemişse alerjen listesi eksik olarak işaretlenir', () => {
    const r = productNutrition(new CostEngine(base), 'p1');
    expect(r.allergens).toEqual([]);
    expect(r.unknownAllergens.length).toBeGreaterThan(0);
    expect(r.missingNutrition.length).toBe(r.ingredients);
  });

  it('Margarita: gluten ve süt otomatik, kalori reçeteden toplanır', () => {
    const data = withInfo();
    const e = new CostEngine(data);
    const r = productNutrition(e, 'p1');
    expect(r.allergens).toEqual(expect.arrayContaining(['gluten', 'milk']));
    expect(r.unknownAllergens).toEqual([]);
    expect(r.missingNutrition).toEqual([]);
    expect(r.nutrition.kcal!).toBeGreaterThan(0);
  });

  it('ara reçete: 100 g başına değer, çıkan miktara bölünür', () => {
    const data: AppData = JSON.parse(JSON.stringify(base));
    const sub = data.subRecipes.find((s) => s.yieldUnit === 'g' && s.lines.some((l) => l.type === 'ingredient'))!;
    const ing = data.ingredients.find((i) => i.id === sub.lines.find((l) => l.type === 'ingredient')!.refId)!;
    // yalnızca tek hammadde, kcal 100/100 birim
    sub.lines = [{ id: 'x', type: 'ingredient', refId: ing.id, label: '', qty: 1000, yieldPct: 100 }];
    sub.yieldQty = 500;
    ing.unit = 'g';
    ing.nutrition = { kcal: 100, protein: null, fat: null, carbs: null };
    const r = subNutrition(new CostEngine(data), sub.id);
    // 1000 g × 100 kcal/100 g = 1000 kcal → 500 g çıkış → 200 kcal / 100 g
    expect(r.nutrition.kcal).toBeCloseTo(200, 6);
    expect(r.basis).toBe('100 g');
  });
});
