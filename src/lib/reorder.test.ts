import { describe, expect, it } from 'vitest';
import { chooseSupplier, groupBySupplier, orderText, suggestOrders, waPhone } from './reorder';
import { DEFAULT_SETTINGS } from '../store';
import type { Ingredient, PurchaseOrder, Supplier, SupplierItem, UsageRow } from '../types';

const ing = (id: string, p: Partial<Ingredient> = {}) => ({
  id, name: id, group: '', unit: 'g', packageSize: 1000, packagePrice: 100, vatPct: 0, wastePct: 0, supplier: '', notes: '', updatedAt: '', priceHistory: [], ...p,
}) as Ingredient;
const sups: Supplier[] = [{ id: 's1', name: 'Metro', leadDays: 2 }, { id: 's2', name: 'Be-Sa' }];
const items: SupplierItem[] = [{ id: 'i1', name: 'Un', ingredientId: 'un', prices: { s1: 120, s2: 95 }, date: '' }];
const u = (id: string, d14: number, firstUse = '2026-11-01'): UsageRow => ({ ingredientId: id, d7: d14 / 2, d14, d28: d14 * 2, firstUse });
const base = { suppliers: sups, supplierItems: items, settings: { ...DEFAULT_SETTINGS }, openOrders: [] as PurchaseOrder[], today: '2026-11-22' };

describe('tedarikçi seçimi', () => {
  it('hammaddede yazılı tedarikçi önceliklidir, yoksa en ucuz', () => {
    expect(chooseSupplier(ing('un', { supplier: 'metro' }), sups, items)).toMatchObject({ supplier: { id: 's1' }, price: 120, reason: 'preferred' });
    expect(chooseSupplier(ing('un'), sups, items)).toMatchObject({ supplier: { id: 's2' }, price: 95, reason: 'cheapest' });
    expect(chooseSupplier(ing('tuz'), sups, items)).toMatchObject({ supplier: null, reason: 'none' });
  });
});

describe('sipariş önerisi', () => {
  it('günlük tüketim, sipariş noktası ve paket yuvarlama', () => {
    // 14 günde 14 kg → günlük 1000 g; Metro tedarik 2 gün + 2 emniyet günü; 7 günlük; min 500 g
    // sipariş noktası 4000+500 = 4500; stok 2000 → sipariş; hedef 4500 + 7000 = 11500; ihtiyaç 9500 → 10 paket
    const r = suggestOrders({ ...base, ingredients: [ing('un', { supplier: 'Metro', minStock: 500 })], stock: new Map([['un', 2000]]), usage: [u('un', 14000)] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ daily: 1000, leadDays: 2, reorderPoint: 4500, target: 11500, packages: 10, packagePrice: 120, urgency: 'urgent' });
    expect(r[0].daysLeft).toBe(2);
  });

  it('stok yeterliyse veya siparişte yeterli miktar varsa önermez', () => {
    const p = { ...base, ingredients: [ing('un', { supplier: 'Metro', minStock: 500 })], usage: [u('un', 14000)] };
    expect(suggestOrders({ ...p, stock: new Map([['un', 5000]]) })).toHaveLength(0);
    expect(suggestOrders({ ...p, stock: new Map([['un', 3000]]), safetyDays: 0 })).toHaveLength(0);
    const open = [{ status: 'ordered', items: [{ ingredientId: 'un', packages: 3, packageSize: 1000 }] }] as PurchaseOrder[];
    expect(suggestOrders({ ...p, stock: new Map([['un', 2000]]), openOrders: open })).toHaveLength(0);
    const received = [{ status: 'received', items: [{ ingredientId: 'un', packages: 1, packageSize: 1000 }] }] as PurchaseOrder[];
    expect(suggestOrders({ ...p, stock: new Map([['un', 2000]]), openOrders: received })).toHaveLength(1);
  });

  it('takip yeni başladıysa ortalama ilk kullanımdan hesaplanır; tüketimsiz ama minimumun altındakiler de önerilir', () => {
    const r = suggestOrders({ ...base, ingredients: [ing('un'), ing('tuz', { minStock: 2000, packageSize: 750 })], stock: new Map(), usage: [u('un', 4000, '2026-11-21')] });
    const un = r.find((x) => x.ing.id === 'un')!;
    expect(un.daily).toBe(2000); // 4000 g / 2 gün
    expect(un.urgency).toBe('out');
    const tuz = r.find((x) => x.ing.id === 'tuz')!;
    expect(tuz).toMatchObject({ daily: 0, packages: 3, urgency: 'out' }); // 2000 / 750 → 3 paket
  });

  it('tedarikçiye göre gruplar; tedarikçisiz en sonda', () => {
    const r = suggestOrders({ ...base, ingredients: [ing('un'), ing('tuz', { minStock: 2000 })], stock: new Map(), usage: [u('un', 14000)] });
    const g = groupBySupplier(r);
    expect(g.map((x) => x.supplier?.name ?? '—')).toEqual(['Be-Sa', '—']);
    expect(g[0].total).toBe(g[0].items[0].packages * 95);
  });
});

describe('gönderim', () => {
  it('sipariş metni ve WhatsApp numarası', () => {
    const t = orderText({ number: 7, supplierName: 'Metro', expectedDate: '2026-11-24', note: 'Sabah teslim', items: [{ ingredientId: 'un', name: 'Un', packages: 2, packageSize: 25000, packagePrice: 300 }] }, 'Restoran', () => '25 kg');
    expect(t).toContain('Restoran sipariş #7');
    expect(t).toContain('• Un: 2 × 25 kg');
    expect(t).toContain('Teslim: 24.11.2026');
    expect(waPhone('0532 123 45 67')).toBe('905321234567');
    expect(waPhone('5321234567')).toBe('905321234567');
    expect(waPhone('+90 532 123 45 67')).toBe('905321234567');
    expect(waPhone('')).toBe('');
  });
});
