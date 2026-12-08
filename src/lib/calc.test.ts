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

import { consumptionOf } from './stock';
describe('stoktan düşüm (reçete açılımı)', () => {
  it('Margarita: 2 porsiyon → 400 g mozzarella, hamur ve sos hammaddeleri', () => {
    const e = new CostEngine(data);
    const c = consumptionOf(e, 'p1', 2);
    const moz = data.ingredients.find((i) => i.name === 'Mozzerella Rende')!;
    const un = data.ingredients.find((i) => i.name === 'Un 25kg (Ova)')!;
    expect(c.get(moz.id)).toBeCloseTo(400, 6);
    expect(c.get(un.id)).toBeCloseTo((11250 / 60) * 2, 6); // 60 top hamurda 11,25 kg un
  });
  it('her ürün için tüketim × birim maliyet = reçete maliyeti (ek katsayı ve sabit kalem hariç)', () => {
    // ek katsayıları ve sabit kalemleri nötrle; geriye kalan maliyet tamamen hammadde tüketiminden gelmeli
    const plain: AppData = {
      ...data,
      subRecipes: data.subRecipes.map((s) => ({ ...s, costFactor: 1, lines: s.lines.filter((l) => l.type !== 'fixed') })),
      products: data.products.map((p) => ({ ...p, lines: p.lines.filter((l) => l.type !== 'fixed') })),
    };
    const e = new CostEngine(plain);
    for (const p of plain.products) {
      const c = consumptionOf(e, p.id, 1);
      let v = 0;
      c.forEach((q, id) => (v += q * e.ingredientUnitCost(id)));
      expect(v).toBeCloseTo(e.productCost(p.id), 6);
    }
  });
});

import { avg as avgOf, menuRows as rowsOf } from './calc';
describe('aktif/pasif ve menüde göster', () => {
  const withFlags = (patch: Record<string, { archived?: boolean; hidden?: boolean }>, menuId = 'm1'): AppData => ({
    ...data,
    products: data.products.map((p) => ({ ...p, ...(patch[p.id]?.archived ? { archived: true } : {}) })),
    menus: data.menus.map((m) => (m.id !== menuId ? m : {
      ...m, categories: m.categories.map((c) => ({ ...c, items: c.items.map((it) => (patch[it.productId]?.hidden ? { ...it, hidden: true } : it)) })),
    })),
  });
  it('pasif ve gizli ürünler menü satırlarına ve ortalamalara girmez', () => {
    const base = rowsOf(data, new CostEngine(data), 'm1');
    const d = withFlags({ p5: { archived: true }, p1: { hidden: true } }); // Bonfile pizza pasif, Margarita gizli
    const e = new CostEngine(d);
    const rows = rowsOf(d, e, 'm1');
    expect(rows.length).toBe(base.length - 2);
    expect(rows.some((r) => r.item.productId === 'p5' || r.item.productId === 'p1')).toBe(false);
    const all = rowsOf(d, e, 'm1', { includeHidden: true });
    expect(all.length).toBe(base.length);
    expect(all.find((r) => r.item.productId === 'p5')!.hidden).toBe('inactive');
    expect(all.find((r) => r.item.productId === 'p1')!.hidden).toBe('hidden');
    // Bonfile pizza (FC %39) çıkınca pizza ortalama FC düşer
    const pizzaFc = (rs: typeof rows) => avgOf(rs.filter((r) => r.categoryName === 'Pizzalar').map((r) => r.a.foodCostPct))!;
    const withoutBoth = base.filter((r) => r.item.productId !== 'p5' && r.item.productId !== 'p1');
    expect(pizzaFc(rows)).toBeCloseTo(pizzaFc(withoutBoth), 10);
  });
  it('menüde gizleme yalnızca o menüyü (şubeyi) etkiler', () => {
    // aynı ürünü içeren ikinci bir menü (ör. Beykoz şubesi)
    const m1 = data.menus.find((m) => m.id === 'm1')!;
    const two: AppData = { ...data, menus: [...data.menus, { ...m1, id: 'beykoz', name: 'Beykoz Menü' }] };
    const d = { ...two, menus: two.menus.map((m) => (m.id !== 'beykoz' ? m : { ...m, categories: m.categories.map((c) => ({ ...c, items: c.items.map((it) => (it.productId === 'p1' ? { ...it, hidden: true } : it)) })) })) };
    const e = new CostEngine(d);
    expect(rowsOf(d, e, 'beykoz').some((r) => r.item.productId === 'p1')).toBe(false);
    expect(rowsOf(d, e, 'm1').some((r) => r.item.productId === 'p1')).toBe(true);
  });
  it('pasif ürünün kendi maliyeti ve onu kullanan reçeteler değişmez', () => {
    const d = withFlags({ p5: { archived: true } });
    expect(new CostEngine(d).productCost('p5')).toBeCloseTo(new CostEngine(data).productCost('p5'), 10);
  });
});

import { categorySettings, multiplierFor } from './calc';
describe('kategori bazında tavsiye çarpanı', () => {
  const s = { ...data.settings, recommendedMultiplier: 3.3, categoryMultipliers: { İçecekler: 4 }, categoryTargets: { İçecekler: 25 } };
  it('tanımlı kategoride kendi çarpanı, diğerlerinde genel çarpan', () => {
    expect(multiplierFor(s, 'İçecekler')).toBe(4);
    expect(multiplierFor(s, 'Pizzalar')).toBe(3.3);
    expect(multiplierFor(s, null)).toBe(3.3);
  });
  it('menü satırlarının tavsiye fiyatı kategori çarpanıyla hesaplanır, hedef korunur', () => {
    const cs = categorySettings(s, 'İçecekler');
    expect(analyze(10, null, cs).recommended).toBeCloseTo(40, 6);
    expect(cs.targetFoodCostPct).toBe(25);
    expect(analyze(10, null, categorySettings(s, 'Pizzalar')).recommended).toBeCloseTo(33, 6);
  });
  it('yalnızca çarpanı olan kategoride hedef değişmez', () => {
    const cs = categorySettings({ ...s, categoryTargets: {} }, 'İçecekler');
    expect(cs.recommendedMultiplier).toBe(4);
    expect(cs.targetFoodCostPct).toBe(data.settings.targetFoodCostPct);
  });
});

import { productionConsumption, stockConsumptionOfItems } from './stock';
describe('ara reçete hammaddeleri üretimde / satışta düşer', () => {
  const make = (deductAt?: 'sale') => {
    const d = JSON.parse(JSON.stringify(seed)) as AppData;
    const s2 = d.subRecipes.find((s) => s.id === 's2')!;
    s2.stockTracked = true;
    if (deductAt) s2.deductAt = deductAt;
    return { e: new CostEngine(d), marg: d.products.find((p) => p.name === 'Margarita')!.id, un: s2.lines[0].refId! };
  };
  it('üretimde (varsayılan): satışta yalnızca hamur stoğu, üretimde hammaddeler', () => {
    const { e, marg, un } = make();
    const r = stockConsumptionOfItems(e, [{ productId: marg, qty: 1 }]);
    expect(r.subs.get('s2')).toBe(1);
    expect(r.ingredients.get(un)).toBeUndefined();
    expect(productionConsumption(e, 's2', 60).ingredients.get(un)).toBeCloseTo(11250, 6);
  });
  it('satışta: satışta hamur stoğu + 1/60 hammadde, üretimde hammadde düşmez', () => {
    const { e, marg, un } = make('sale');
    const r = stockConsumptionOfItems(e, [{ productId: marg, qty: 1 }]);
    expect(r.subs.get('s2')).toBe(1);
    expect(r.ingredients.get(un)).toBeCloseTo(187.5, 6);
    expect(productionConsumption(e, 's2', 60).ingredients.size).toBe(0);
  });
});

describe('satışta ilave topping', () => {
  it('topping satırı adet kadar stoktan düşer, ürün tüketimine eklenir', () => {
    const d = JSON.parse(JSON.stringify(seed)) as AppData;
    const e = new CostEngine(d);
    const t = d.toppings.find((x) => x.line.type === 'ingredient' && x.line.refId && x.line.qty > 0)!;
    const marg = d.products.find((p) => p.name === 'Margarita')!.id;
    const base = stockConsumptionOfItems(e, [{ productId: marg, qty: 2 }]).ingredients.get(t.line.refId!) ?? 0;
    const r = stockConsumptionOfItems(e, [{ productId: marg, qty: 2 }], [{ line: t.line, qty: 3 }]);
    expect(r.ingredients.get(t.line.refId!)).toBeCloseTo(base + (t.line.qty / ((t.line.yieldPct || 100) / 100)) * 3, 6);
  });
});
