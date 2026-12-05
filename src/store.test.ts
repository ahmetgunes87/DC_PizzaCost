import { beforeEach, describe, expect, it } from 'vitest';
import { useStore, getData } from './store';
import seed from './data/seed.json';
import type { AppData } from './types';
import { CostEngine, menuRows } from './lib/calc';

const S = () => useStore.getState();
const cost = (pid: string) => new CostEngine(getData()).productCost(pid);

describe('store işlemleri', () => {
  beforeEach(() => S().hydrate(seed as unknown as AppData));

  it('hammadde fiyatı değişince ürün maliyeti güncellenir ve geçmiş tutulur', () => {
    const moz = S().ingredients.find((i) => i.name === 'Mozzerella Rende')!;
    const before = cost('p1');
    S().setIngredientPrice(moz.id, 600, 'test', '2026-11-01');
    const after = cost('p1');
    // Margarita'da 200 g mozzarella: (600-480)*1.08/1000*200 = 25,92 ₺ artış
    expect(after - before).toBeCloseTo(25.92, 6);
    const ing = S().ingredients.find((i) => i.id === moz.id)!;
    expect(ing.priceHistory[ing.priceHistory.length - 1]).toMatchObject({ date: '2026-11-01', price: 600, note: 'test' });
    expect(ing.priceHistory.length).toBe(2);
  });

  it('toplu fiyatlandırma eski fiyatı saklar', () => {
    S().bulkSetPrices('m1', [{ productId: 'p1', price: 900, keepOld: true }]);
    const it = S().menus[0].categories[0].items.find((i) => i.productId === 'p1')!;
    expect(it).toMatchObject({ price: 900, oldPrice: 830 });
  });

  it('ürün kopyalama ve silme menüleri tutarlı bırakır', () => {
    const nid = S().duplicateProduct('p1');
    expect(cost(nid)).toBeCloseTo(cost('p1'), 8);
    S().deleteProduct('p1');
    const rows = menuRows(getData(), new CostEngine(getData()), 'm1');
    expect(rows.some((r) => r.item.productId === 'p1')).toBe(false);
  });

  it('simülasyon uygulaması fiyatları yüzde ile artırır', () => {
    const b = S().ingredients.find((i) => i.name === 'Bonfile')!;
    S().applyScenario([{ ingredientId: b.id, pct: 10 }], 'sim');
    expect(S().ingredients.find((i) => i.id === b.id)!.packagePrice).toBeCloseTo(2860, 6);
  });

  it('ara reçete satırı değişince bağlı ürün maliyeti değişir', () => {
    const s1 = S().subRecipes.find((s) => s.name === 'Domates Sos')!;
    const before = cost('p1');
    S().updateSubRecipe(s1.id, { yieldQty: s1.yieldQty / 2 });
    expect(cost('p1') - before).toBeGreaterThan(0);
  });
});

describe('kategori kuralları yeniden adlandırmada taşınır', () => {
  beforeEach(() => S().hydrate(seed as unknown as AppData));
  it('çarpan ve hedef yeni ada geçer, eski ad kullanılmıyorsa silinir', () => {
    const m = S().menus[0];
    const c = m.categories[0];
    S().updateSettings({ categoryMultipliers: { [c.name]: 4 }, categoryTargets: { [c.name]: 22 } });
    const old = c.name;
    S().renameCategory(m.id, c.id, 'Yeni Ad');
    const still = S().menus.some((x) => x.categories.some((y) => y.name === old));
    expect(S().settings.categoryMultipliers?.['Yeni Ad']).toBe(4);
    expect(S().settings.categoryTargets?.['Yeni Ad']).toBe(22);
    expect(old in (S().settings.categoryTargets ?? {})).toBe(still);
  });
});
