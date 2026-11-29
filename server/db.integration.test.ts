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
import { T, closePool, getPool } from './db.js';
// @ts-expect-error JS modülü
import { migrate } from './schema.js';
// @ts-expect-error JS modülü
import { deleteEntity, loadAll, putEntity, replaceAll } from './repo.js';
// @ts-expect-error JS modülü
import { addMovements, createOrder, deleteOrder, exportStock, listOrders, stockCount, stockSummary } from './stock.js';

const run = process.env.DB_INTEGRATION === '1';

describe.runIf(run)('Veritabanı (MySQL) entegrasyonu', () => {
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

  it('hammadde ve satış fiyatı senaryoları yazılıp okunur', async () => {
    const ingSc = { id: 'sc-ing', name: 'Hammadde', createdAt: '2026-11-28', changes: [{ ingredientId: 'i1', pct: 10 }] };
    const priceSc = {
      id: 'sc-price', name: 'Pizza zammı', createdAt: '2026-11-28', changes: [],
      price: { menuId: 'm1', rules: [{ kind: 'category', ref: 'Pizza', pct: 8 }], overrides: { p1: 900 }, volumePct: -5 },
    };
    await putEntity('scenarios', ingSc, 0);
    await putEntity('scenarios', priceSc, 0);
    const d = (await loadAll()) as AppData;
    expect(d.scenarios!.find((x) => x.id === 'sc-ing')).toEqual(ingSc);
    expect(d.scenarios!.find((x) => x.id === 'sc-price')).toEqual(priceSc);
    await deleteEntity('scenarios', 'sc-ing');
    await deleteEntity('scenarios', 'sc-price');
  }, 60000);

  it('menüde gizli satır menüye özel saklanır; eski ürün bayrağı ilk açılışta dönüştürülür', async () => {
    await replaceAll(seed);
    const s = seed as unknown as AppData;
    const m1 = s.menus[0];
    const pid = m1.categories[0].items[0].productId;
    const copy = { ...m1, id: 'm_beykoz', name: 'Beykoz Menü', categories: m1.categories.map((c) => ({ ...c, id: `${c.id}_b`, items: c.items.map((i) => (i.productId === pid ? { ...i, hidden: true } : i)) })) };
    await putEntity('menus', copy, 1);
    let d = (await loadAll()) as AppData;
    const item = (menuId: string) => d.menus.find((m) => m.id === menuId)!.categories.flatMap((c) => c.items).find((i) => i.productId === pid)!;
    expect(item('m_beykoz').hidden).toBe(true);
    expect(item(m1.id).hidden).toBeUndefined();
    // eski sürüm: ürün bayrağı → migrate ile her menüde gizli satır, bayrak temizlenir
    const pool = await getPool();
    await pool.request().query(`UPDATE ${T('Products')} SET HideInMenu=1 WHERE Id=N'${pid}'`);
    await migrate(() => {});
    d = (await loadAll()) as AppData;
    expect(item(m1.id).hidden).toBe(true);
    expect((await pool.request().query(`SELECT HideInMenu FROM ${T('Products')} WHERE Id=N'${pid}'`)).recordset[0].HideInMenu).toBe(false);
    // eski yedek: ürün bayrağı menü satırına taşınır
    await replaceAll({ ...s, products: s.products.map((p) => (p.id === pid ? { ...p, hideInMenu: true } : p)) });
    d = (await loadAll()) as AppData;
    expect(item(m1.id).hidden).toBe(true);
    expect(d.products.find((p) => p.id === pid)!.hideInMenu).toBeUndefined();
    await replaceAll(seed);
  }, 120000);

  it('stok: sayım, satış girişi, fire, yedekten dönüş ve satışın geri alınması', async () => {
    await replaceAll(seed);
    const s = seed as unknown as AppData;
    const moz = s.ingredients.find((i) => i.name === 'Mozzerella Rende')!.id;
    const qty = async () => ((await stockSummary()) as { ingredientId: string; qty: number }[]).find((r) => r.ingredientId === moz)?.qty ?? 0;
    expect(await stockCount({ date: '2026-11-01', counts: [{ ingredientId: moz, counted: 10000 }] })).toBe(1);
    expect(await qty()).toBe(10000);
    // fark yok: stok değişmez ama sayım yine kaydedilir (varyans raporu sayılan günü buradan bilir)
    expect(await stockCount({ date: '2026-11-01', counts: [{ ingredientId: moz, counted: 10000 }] })).toBe(1);
    expect(await qty()).toBe(10000);
    const { id } = await createOrder({ date: '2026-11-02', note: 'test', items: [{ productId: 'p1', productName: 'Margarita', qty: 3, unitCost: 130.94, unitPrice: 830 }], consumption: [{ ingredientId: moz, qty: 600 }] });
    expect(await qty()).toBe(9400);
    await addMovements([{ date: '2026-11-03', type: 'waste', ingredientId: moz, qty: -400, note: 'bozuldu' }]);
    expect(await qty()).toBe(9000);
    await expect(addMovements([{ date: '2026-11-03', type: 'waste', ingredientId: moz, qty: 400 }])).rejects.toThrow();
    const backup = { ...(await loadAll()), ...(await exportStock()) };
    await replaceAll(backup);
    expect(await qty()).toBe(9000);
    expect(((await listOrders()) as unknown[]).length).toBe(1);
    await deleteOrder(id);
    expect(await qty()).toBe(9600);
    await replaceAll(seed);
  }, 120000);
});
