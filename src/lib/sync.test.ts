import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import seed from '../data/seed.json';
import type { AppData } from '../types';

const calls: { method: string; url: string; body?: unknown }[] = [];
vi.mock('./api', () => ({
  api: {
    put: vi.fn(async (url: string, body: unknown) => { calls.push({ method: 'PUT', url, body }); return { ok: true }; }),
    del: vi.fn(async (url: string) => { calls.push({ method: 'DELETE', url }); return { ok: true }; }),
    load: vi.fn(async () => JSON.parse(JSON.stringify(seed))),
  },
}));

const { useStore } = await import('../store');
const sync = await import('./sync');
const S = () => useStore.getState();

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = { addEventListener: () => {} };
  sync.startSync();
});
beforeEach(() => {
  sync.hydrate(JSON.parse(JSON.stringify(seed)) as AppData);
  calls.length = 0;
});

describe('kaydet / taslak modeli', () => {
  it('düzenleme veritabanına hemen gitmez, bekleyen değişiklik olur', async () => {
    const moz = S().ingredients.find((i) => i.name === 'Mozzerella Rende')!;
    S().setIngredientPrice(moz.id, 600);
    await new Promise((r) => setTimeout(r, 700));
    expect(calls).toHaveLength(0);
    expect(sync.useSync.getState().pending).toBe(1);
    const sum = sync.pendingSummary();
    expect(sum[0]).toMatchObject({ kind: 'update', area: 'Hammadde', name: 'Mozzerella Rende' });
    expect(sum[0].details.join()).toContain('Paket fiyatı: 480,00 ₺ → 600,00 ₺');
  });

  it('eski haline getirilen değişiklik listeden düşer', () => {
    const p = S().products[0];
    S().updateProduct(p.id, { name: 'Geçici' });
    expect(sync.useSync.getState().pending).toBe(1);
    S().updateProduct(p.id, { name: p.name });
    expect(sync.useSync.getState().pending).toBe(0);
  });

  it('kaydedilmeden silinen yeni kayıt hiç gönderilmez', () => {
    const id = S().addProduct({ name: 'Deneme' });
    expect(sync.useSync.getState().pending).toBe(1);
    expect(sync.pendingSummary()[0].kind).toBe('new');
    S().deleteProduct(id);
    expect(sync.useSync.getState().pending).toBe(0);
  });

  it('kaydet: önce ürün, sonra menü, silmeler en son; sonrasında bekleyen kalmaz', async () => {
    const id = S().addProduct({ name: 'Yeni Pizza' });
    S().addMenuItem('m1', S().menus[0].categories[0].id, id, 999);
    S().deleteTopping(S().toppings[0].id);
    S().updateSettings({ roundTo: 5 });
    const summary = sync.pendingSummary();
    expect(summary.find((x) => x.area === 'Menü')!.details).toContain('Eklendi: Yeni Pizza (Pizzalar)');
    expect(await sync.saveAll()).toBe(true);
    const urls = calls.map((c) => `${c.method} ${c.url.split('?')[0]}`);
    expect(urls[0]).toBe('PUT /api/settings');
    expect(urls.indexOf(`PUT /api/products/${id}`)).toBeLessThan(urls.indexOf('PUT /api/menus/m1'));
    expect(urls[urls.length - 1]).toMatch(/^DELETE \/api\/toppings\//);
    expect(sync.useSync.getState().pending).toBe(0);
    // kaydedilen hal yeni karşılaştırma tabanı olur
    S().updateSettings({ roundTo: 10 });
    expect(sync.pendingSummary()[0].details).toContain('Yuvarlama: 5 → 10');
  });

  it('vazgeç: veritabanındaki hale döner', async () => {
    S().updateProduct('p1', { name: 'Değişti' });
    await sync.discardAndReload();
    expect(S().products.find((p) => p.id === 'p1')!.name).toBe('Margarita');
    expect(sync.useSync.getState().pending).toBe(0);
  });
});
