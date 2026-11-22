/**
 * Gerçek bir SQL Server'a karşı uçtan uca test.
 * Çalıştırmak için:  DB_INTEGRATION=1 npx vitest run server/db.integration.test.ts
 * DİKKAT: Hedef şemadaki (DB_SCHEMA) tüm veriyi siler; yalnızca test veritabanında çalıştırın.
 */
import { afterAll, describe, expect, it } from 'vitest';
import seed from '../src/data/seed.json';
import expected from '../tools/expected_costs.json';
import { CostEngine } from '../src/lib/calc';
import type { AppData } from '../src/types';
// @ts-expect-error JS modülü
import { closePool } from './db.js';
// @ts-expect-error JS modülü
import { migrate } from './schema.js';
// @ts-expect-error JS modülü
import { deleteEntity, loadAll, putEntity, replaceAll } from './repo.js';

const run = process.env.DB_INTEGRATION === '1';

describe.runIf(run)('MS SQL entegrasyonu', () => {
  afterAll(() => closePool());

  it('şema oluşturulur ve tekrar çalıştırmak sorun çıkarmaz', async () => {
    await migrate(() => {});
    await migrate(() => {});
  }, 60000);

  it('Excel verisi yazılıp okunduğunda maliyetler birebir aynı kalır', async () => {
    await replaceAll(seed);
    const d = (await loadAll()) as AppData;
    const s = seed as unknown as AppData;
    expect(d.ingredients.length).toBe(s.ingredients.length);
    expect(d.subRecipes.length).toBe(s.subRecipes.length);
    expect(d.products.length).toBe(s.products.length);
    expect(d.toppings.length).toBe(s.toppings.length);
    expect(d.supplierItems.length).toBe(s.supplierItems.length);
    expect(d.importIssues.length).toBe(s.importIssues.length);
    expect(d.settings).toEqual(s.settings);
    const e = new CostEngine(d);
    for (const [id, v] of Object.entries((expected as { products: Record<string, number> }).products)) expect(e.productCost(id)).toBeCloseTo(v, 4);
    // menü sırası ve fiyatları
    const items = (m: AppData) => m.menus.flatMap((x) => x.categories.flatMap((c) => c.items.map((i) => `${c.name}|${i.productId}|${i.price}|${i.oldPrice}`)));
    expect(items(d)).toEqual(items(s));
    // satır sırası korunur
    expect(d.products.find((p) => p.id === 'p1')!.lines.map((l) => l.label)).toEqual(s.products.find((p) => p.id === 'p1')!.lines.map((l) => l.label));
  }, 180000);

  it('tekil kayıt güncelleme, fiyat geçmişi ve silme', async () => {
    const d = (await loadAll()) as AppData;
    const ing = { ...d.ingredients[0], packagePrice: 999, priceHistory: [...d.ingredients[0].priceHistory, { date: '2026-11-22', price: 999, note: 'test' }] };
    await putEntity('ingredients', ing, 0);
    const p = { ...d.products[0], name: 'Test Ürünü', lines: d.products[0].lines.slice(0, 1) };
    await putEntity('products', p, 0);
    let d2 = (await loadAll()) as AppData;
    expect(d2.ingredients.find((i) => i.id === ing.id)!.priceHistory.slice(-1)[0]).toEqual({ date: '2026-11-22', price: 999, note: 'test' });
    expect(d2.products.find((x) => x.id === p.id)!.lines.length).toBe(1);
    await deleteEntity('products', p.id);
    d2 = (await loadAll()) as AppData;
    expect(d2.products.some((x) => x.id === p.id)).toBe(false);
    // ürün silinince menüden de düşer (FK cascade)
    expect(d2.menus.some((m) => m.categories.some((c) => c.items.some((i) => i.productId === p.id)))).toBe(false);
    await replaceAll(seed); // temizle
  }, 120000);
});
