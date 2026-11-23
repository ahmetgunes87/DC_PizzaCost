import { describe, expect, it } from 'vitest';
import seed from '../data/seed.json';
import { CostEngine } from './calc';
import { prepPlan, roundPrep } from './prep';
import { productionConsumption, stockConsumptionOfItems } from './stock';
import type { AppData } from '../types';

const base = seed as unknown as AppData;
const clone = (): AppData => JSON.parse(JSON.stringify(base));

describe('hazırlık planı', () => {
  it('Margarita satışından hamur ve sos ihtiyacı; elde olan düşülür', () => {
    const data = clone();
    const e = new CostEngine(data);
    const p1 = data.products.find((p) => p.id === 'p1')!;
    const subLines = p1.lines.filter((l) => l.type === 'sub');
    expect(subLines.length).toBeGreaterThan(0);
    const first = subLines[0];
    const per = first.qty / ((first.yieldPct || 100) / 100) / (p1.portions || 1);
    const plan = prepPlan(e, [{ productId: 'p1', qty: 45 }], (id) => (id === first.refId ? 5 * per : 0));
    const row = plan.find((r) => r.subId === first.refId)!;
    expect(row.need).toBeCloseTo(45 * per, 6);
    expect(row.toPrepare).toBeCloseTo(40 * per, 6);
    expect(row.usedBy[0].name).toBe(p1.name);
  });

  it('iç içe ara reçete: içteki ihtiyaç dıştakinin hazırlanacak miktarından', () => {
    const data = clone();
    const inner = data.subRecipes[0];
    const outer = data.subRecipes[1];
    outer.yieldQty = 1000;
    outer.lines = [{ id: 'o1', type: 'sub', refId: inner.id, label: '', qty: 200, yieldPct: 100 }];
    const prod = data.products.find((p) => p.id === 'p1')!;
    prod.portions = 1;
    prod.lines = [{ id: 'x', type: 'sub', refId: outer.id, label: '', qty: 100, yieldPct: 100 }];
    const e = new CostEngine(data);
    // 30 porsiyon → dış 3000; elde 1000 → 2000 hazırlanır → iç ihtiyaç 400
    const plan = prepPlan(e, [{ productId: 'p1', qty: 30 }], (id) => (id === outer.id ? 1000 : 0));
    expect(plan.find((r) => r.subId === outer.id)!.toPrepare).toBe(2000);
    expect(plan.find((r) => r.subId === inner.id)!.need).toBeCloseTo(400, 6);
    expect(plan.findIndex((r) => r.subId === outer.id)).toBeLessThan(plan.findIndex((r) => r.subId === inner.id));
  });

  it('stokta takip edilen ara reçete satışta açılmaz, üretimde hammaddeye açılır', () => {
    const data = clone();
    const p1 = data.products.find((p) => p.id === 'p1')!;
    const subId = p1.lines.find((l) => l.type === 'sub')!.refId!;
    const sub = data.subRecipes.find((s) => s.id === subId)!;
    const plain = stockConsumptionOfItems(new CostEngine(data), [{ productId: 'p1', qty: 1 }]);
    expect(plain.subs.size).toBe(0);
    sub.stockTracked = true;
    const e = new CostEngine(data);
    const tracked = stockConsumptionOfItems(e, [{ productId: 'p1', qty: 1 }]);
    expect(tracked.subs.get(subId)).toBeGreaterThan(0);
    expect(tracked.ingredients.size).toBeLessThan(plain.ingredients.size);
    const prod = productionConsumption(e, subId, sub.yieldQty);
    const direct = sub.lines.filter((l) => l.type === 'ingredient');
    if (direct.length) expect(prod.ingredients.get(direct[0].refId!)).toBeCloseTo(direct[0].qty / ((direct[0].yieldPct || 100) / 100), 6);
  });

  it('yuvarlama', () => {
    expect(roundPrep('adet', 44.2)).toBe(45);
    expect(roundPrep('g', 2710)).toBe(2800);
    expect(roundPrep('g', 120)).toBe(150);
    expect(roundPrep('g', 0)).toBe(0);
  });
});
