// @ts-nocheck
/**
 * API sözleşme testi: kullanıcı girişi, yetkiler, sürüm kontrolü, değişiklik kaydı, stok, satış, alarmlar, QR menü, asistan.
 * Çalışan bir API'ye (API_BASE) karşı uçtan uca çalışır; boş veritabanı ve Excel başlangıç verisi bekler.
 * Çalıştırmak için:  api/contract-test.sh   (sunucuyu geçici veritabanıyla başlatır, testleri çalıştırır)
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import seed from '../../../src/data/seed.json';
import { CostEngine, affectedProducts as clientAffected } from '../../../src/lib/calc';
import { DEFAULT_ROLES, PERMS } from '../../../src/lib/perms';
import { DEFAULT_SETTINGS } from '../../../src/store';

vi.setConfig({ testTimeout: 60000, hookTimeout: 180000 });

const external = process.env.API_BASE ?? '';
const run = !!external;

type Res = { status: number; body: any; cookie?: string };
const PERMS_ALL = ['reports', 'ingredients', 'recipes', 'menus', 'suppliers', 'stock', 'orders', 'ordersDelete', 'settings', 'data', 'users'];
let base = '';

function call(method: string, path: string, body?: unknown, opt: { cookie?: string; headers?: Record<string, string>; noCsrf?: boolean } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request(base + path, {
      method,
      headers: {
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(opt.noCsrf ? {} : { 'X-CostApp': '1' }),
        ...(opt.cookie ? { Cookie: opt.cookie } : {}),
        ...(opt.headers ?? {}),
      },
    }, (r) => {
      let b = '';
      r.on('data', (c) => (b += c));
      r.on('end', () => {
        const sc = r.headers['set-cookie']?.[0]?.split(';')[0];
        resolve({ status: r.statusCode ?? 0, body: b ? JSON.parse(b) : null, cookie: sc });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

describe.runIf(run)('kullanıcı girişi ve yetkiler (API)', () => {
  let admin = '', chef = '', cashier = '', viewer = '';
  const ids: Record<string, string> = {};

  beforeAll(() => { base = external.replace(/\/$/, ''); });


  it('kurulum: kod olmadan yönetici oluşturulamaz, doğru kodla oluşur', async () => {
    const st = await call('GET', '/api/auth/status');
    expect(st.body.setupRequired).toBe(true);
    expect(st.body.user).toBeNull();
    expect((await call('GET', '/api/data')).status).toBe(401);
    expect((await call('POST', '/api/auth/setup', { code: 'YANLIS00', username: 'admin', password: 'Admin12345' })).status).toBe(403);
    const code = readFileSync(process.env.SETUP_CODE_FILE!, 'utf-8').match(/\n([A-Z0-9x]{8})\n/i)![1];
    const r = await call('POST', '/api/auth/setup', { code, username: 'admin', displayName: 'Yönetici', password: 'Admin12345' });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('admin');
    admin = r.cookie!;
    expect((await call('POST', '/api/auth/setup', { code, username: 'x2', password: 'Admin12345' })).status).toBe(400); // tek kullanımlık
  });

  it('rol tablosu arayüzdekiyle aynı (src/lib/perms.ts)', async () => {
    const roles = (await call('GET', '/api/roles', undefined, { cookie: admin })).body;
    for (const [id, r] of Object.entries(DEFAULT_ROLES)) {
      expect(roles.find((x: any) => x.id === id)).toMatchObject({ label: r.label, description: r.description, perms: r.perms, builtin: true });
    }
    expect(roles.find((x: any) => x.id === 'admin').perms).toEqual(PERMS);
  });

  it('CSRF: özel başlık olmadan değişiklik isteği reddedilir', async () => {
    expect((await call('POST', '/api/auth/logout', undefined, { cookie: admin, noCsrf: true })).status).toBe(403);
  });

  it('zayıf şifre ve aynı kullanıcı adı reddedilir', async () => {
    expect((await call('POST', '/api/users', { username: 'sef', role: 'chef', password: 'kisa' }, { cookie: admin })).status).toBe(400);
    expect((await call('POST', '/api/users', { username: 'admin', role: 'chef', password: 'Gecici123' }, { cookie: admin })).status).toBe(409);
  });

  it('yönetici kullanıcı oluşturur; geçici şifreyle giren önce şifresini değiştirmeli', async () => {
    for (const [u, role] of [['sef', 'chef'], ['kasa', 'cashier'], ['izleyici', 'viewer']]) {
      const r = await call('POST', '/api/users', { username: u, displayName: u.toUpperCase(), role, password: 'Gecici123' }, { cookie: admin });
      expect(r.status).toBe(200);
      ids[u] = r.body.id;
    }
    const login = await call('POST', '/api/auth/login', { username: 'SEF', password: 'Gecici123' });
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    chef = login.cookie!;
    expect((await call('GET', '/api/data', undefined, { cookie: chef })).status).toBe(403);
    expect((await call('POST', '/api/auth/change-password', { current: 'yanlis', password: 'SefYeni123' }, { cookie: chef })).status).toBe(400);
    expect((await call('POST', '/api/auth/change-password', { current: 'Gecici123', password: 'SefYeni123' }, { cookie: chef })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: chef })).status).toBe(200);
    for (const [u, pw] of [['kasa', 'KasaYeni123'], ['izleyici', 'IzleYeni123']]) {
      const l = await call('POST', '/api/auth/login', { username: u, password: 'Gecici123' });
      await call('POST', '/api/auth/change-password', { current: 'Gecici123', password: pw }, { cookie: l.cookie });
      const l2 = await call('POST', '/api/auth/login', { username: u, password: pw });
      if (u === 'kasa') cashier = l2.cookie!; else viewer = l2.cookie!;
    }
  });

  it('yetkiler: şef reçete düzenler, menü fiyatı değiştiremez', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: chef })).body;
    const p1 = data.products.find((p: any) => p.id === 'p1');
    const v = data.versions['products:p1'];
    expect(v).toBe(1);
    const r = await call('PUT', '/api/products/p1?sort=0', { ...p1, name: 'Margarita Klasik', portions: 1 }, { cookie: chef, headers: { 'If-Match': String(v) } });
    expect(r.status).toBe(200);
    expect(r.body.version).toBe(2);
    const m = data.menus[0];
    expect((await call('PUT', `/api/menus/${m.id}`, m, { cookie: chef, headers: { 'If-Match': '1' } })).status).toBe(403);
    expect((await call('PUT', '/api/settings', data.settings, { cookie: chef })).status).toBe(403);
  });

  it('eşzamanlı düzenleme: eski sürümle yazma 409 verir, zorlanınca yazar', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const p1 = data.products.find((p: any) => p.id === 'p1');
    const stale = await call('PUT', '/api/products/p1', { ...p1, notes: 'yönetici notu' }, { cookie: admin, headers: { 'If-Match': '1' } });
    expect(stale.status).toBe(409);
    expect(stale.body.details.modifiedBy).toBe('SEF');
    expect(stale.body.details.version).toBe(2);
    const forced = await call('PUT', '/api/products/p1', { ...p1, notes: 'yönetici notu' }, { cookie: admin, headers: { 'If-Match': '1', 'X-Force': '1' } });
    expect(forced.status).toBe(200);
    expect(forced.body.version).toBe(3);
  });

  it('değişiklik kaydı: kim, ne, eski → yeni', async () => {
    const all = await call('GET', '/api/audit', undefined, { cookie: admin });
    expect(all.status).toBe(200);
    const edit = all.body.find((a: any) => a.entity === 'products' && a.userName.startsWith('SEF'));
    expect(edit.action).toBe('update');
    expect(edit.changes).toEqual(expect.arrayContaining([{ f: 'Ad', from: 'Margarita', to: 'Margarita Klasik' }]));
    expect(all.body.some((a: any) => a.action === 'login' && a.userName.startsWith('KASA'))).toBe(true);
    // izleyici tüm geçmişi göremez, tek kaydın geçmişini görebilir
    expect((await call('GET', '/api/audit', undefined, { cookie: viewer })).status).toBe(403);
    const one = await call('GET', '/api/audit?entity=products&entityId=p1', undefined, { cookie: viewer });
    expect(one.status).toBe(200);
    expect(one.body.length).toBe(2);
  });

  it('menü fiyat değişikliği ürün adıyla kaydedilir', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const m = JSON.parse(JSON.stringify(data.menus[0]));
    m.categories[0].items[0].price = 999;
    const r = await call('PUT', `/api/menus/${m.id}`, m, { cookie: admin, headers: { 'If-Match': String(data.versions[`menus:${m.id}`]) } });
    expect(r.status).toBe(200);
    const log = (await call('GET', `/api/audit?entity=menus&entityId=${m.id}`, undefined, { cookie: admin })).body[0];
    expect(log.changes[0]).toEqual({ f: 'Margarita Klasik: fiyat', from: 830, to: 999 });
  });

  it('kasa: satış girer, silemez; hammadde değiştiremez', async () => {
    const o = await call('POST', '/api/orders', { date: '2026-11-20', note: '', items: [{ productId: 'p1', productName: 'Margarita', qty: 2, unitCost: 131, unitPrice: 830 }], consumption: [] }, { cookie: cashier });
    expect(o.status).toBe(200);
    expect((await call('DELETE', `/api/orders/${o.body.id}`, undefined, { cookie: cashier })).status).toBe(403);
    expect((await call('DELETE', `/api/orders/${o.body.id}`, undefined, { cookie: admin })).status).toBe(200);
    const data = (await call('GET', '/api/data', undefined, { cookie: cashier })).body;
    expect((await call('PUT', `/api/ingredients/${data.ingredients[0].id}`, data.ingredients[0], { cookie: cashier })).status).toBe(403);
  });

  it('POS aktarımı: kasa aktarır, eşleştirme hatırlanır, aynı gün uyarısı ve değiştirme', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: cashier })).body;
    const ing = data.ingredients[0].id;
    const order = (qty: number) => ({
      date: '2026-11-19', note: 'POS: z.xlsx', sourceRef: 'z.xlsx',
      items: [{ productId: 'p1', productName: 'Margarita', qty, unitCost: 131, unitPrice: 790, listPrice: 830, discount: 40, compQty: 1 }],
      consumption: [{ ingredientId: ing, qty: 100 * qty }],
    });
    const mapping = { posKey: 'margarita pizza', posName: 'MARGARİTA PİZZA', productId: 'p1', ignored: false };
    const ignored = { posKey: 'kola', posName: 'Kola', productId: null, ignored: true };

    expect((await call('GET', '/api/pos/existing?dates=2026-11-19', undefined, { cookie: cashier })).body).toEqual([]);
    const r1 = await call('POST', '/api/pos/import', { orders: [order(3)], replaceIds: [], mappings: [mapping, ignored] }, { cookie: cashier });
    expect(r1.status).toBe(200);
    expect(r1.body.created).toHaveLength(1);

    const cfg = (await call('GET', '/api/pos/config', undefined, { cookie: cashier })).body;
    expect(cfg.mappings.map((m: any) => [m.posKey, m.productId, m.ignored])).toEqual([['kola', null, true], ['margarita pizza', 'p1', false]]);
    expect(cfg.mappings[1].updatedBy).toBe('KASA');

    const ex = (await call('GET', '/api/pos/existing?dates=2026-11-19,2026-11-18', undefined, { cookie: cashier })).body;
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ date: '2026-11-19', sourceRef: 'z.xlsx', items: 1, qty: 3 });

    // değiştirmek silme yetkisi ister
    expect((await call('POST', '/api/pos/import', { orders: [order(5)], replaceIds: [ex[0].id], mappings: [] }, { cookie: cashier })).status).toBe(403);
    const r2 = await call('POST', '/api/pos/import', { orders: [order(5)], replaceIds: [ex[0].id], mappings: [] }, { cookie: admin });
    expect(r2.body.removed).toBe(1);

    const orders = (await call('GET', '/api/orders?from=2026-11-19&to=2026-11-19', undefined, { cookie: admin })).body;
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ source: 'pos', sourceRef: 'z.xlsx' });
    expect(orders[0].items[0]).toMatchObject({ qty: 5, unitPrice: 790, listPrice: 830, discount: 40, compQty: 1 });
    // stok: yalnızca yeni aktarımın tüketimi kalır
    const moves = (await call('GET', `/api/stock/movements?ingredientId=${ing}&from=2026-11-19&to=2026-11-19`, undefined, { cookie: admin })).body;
    expect(moves.filter((m: any) => m.type === 'sale').map((m: any) => m.qty)).toEqual([-500]);

    const log = (await call('GET', '/api/audit?entity=orders', undefined, { cookie: admin })).body;
    expect(log.some((l: any) => /^POS aktarımı 2026-11-19/.test(l.entityName))).toBe(true);
    expect(log.some((l: any) => /eski POS aktarımı yenisiyle değiştirildi/.test(l.entityName))).toBe(true);

    // izleyici aktaramaz; şablon kaydı/silme
    expect((await call('POST', '/api/pos/import', { orders: [order(1)] }, { cookie: viewer })).status).toBe(403);
    const tpl = { name: 'Kasa Z', config: { headers: ['Ürün', 'Adet'], columns: { name: 'Ürün', qty: 'Adet' } } };
    expect((await call('PUT', '/api/pos/templates/t1', tpl, { cookie: cashier })).status).toBe(200);
    expect((await call('GET', '/api/pos/config', undefined, { cookie: admin })).body.templates).toEqual([expect.objectContaining({ id: 't1', name: 'Kasa Z', config: tpl.config })]);
    expect((await call('DELETE', '/api/pos/templates/t1', undefined, { cookie: cashier })).status).toBe(200);
    expect((await call('DELETE', '/api/pos/mappings/kola', undefined, { cookie: cashier })).status).toBe(200);
    expect((await call('GET', '/api/pos/config', undefined, { cookie: admin })).body.mappings).toHaveLength(1);
    await call('DELETE', `/api/orders/${orders[0].id}`, undefined, { cookie: admin });
  });

  it('varyans: açılış + giriş − kapanış, teorik, fire ve açıklanamayan kayıp', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const a = data.ingredients[5].id, b = data.ingredients[6].id;
    const c = (date: string, counts: any[]) => call('POST', '/api/stock/count', { date, note: 'Test sayımı', counts }, { cookie: admin });
    expect((await c('2026-11-21', [{ ingredientId: a, counted: 1000 }, { ingredientId: b, counted: 50 }])).status).toBe(200);
    expect((await call('POST', '/api/stock/movements', [
      { date: '2026-11-22', type: 'purchase', ingredientId: a, qty: 5000, unitPrice: null, note: '' },
      { date: '2026-11-22', type: 'waste', ingredientId: a, qty: -200, unitPrice: null, note: 'yandı' },
    ], { cookie: admin })).status).toBe(200);
    const o = await call('POST', '/api/orders', { date: '2026-11-22', note: '', items: [{ productId: 'p1', productName: 'Margarita', qty: 10, unitCost: 1, unitPrice: 1 }], consumption: [{ ingredientId: a, qty: 4000 }] }, { cookie: admin });
    expect((await c('2026-11-22', [{ ingredientId: a, counted: 1500 }, { ingredientId: b, counted: 50 }])).status).toBe(200);

    const dates = (await call('GET', '/api/stock/count-dates', undefined, { cookie: viewer })).body;
    expect(dates.slice(0, 2)).toEqual([{ date: '2026-11-22', items: 2 }, { date: '2026-11-21', items: 2 }]);
    const v = (await call('GET', '/api/stock/variance?from=2026-11-21&to=2026-11-22', undefined, { cookie: viewer })).body;
    const ra = v.find((x: any) => x.ingredientId === a);
    expect(ra).toMatchObject({ opening: 1000, purchased: 5000, sold: 4000, wasted: 200, closing: 1500, unexplained: 300, counted: true, countedBefore: true });
    // fark 0 olan sayım da "sayıldı" olarak görünür
    expect(v.find((x: any) => x.ingredientId === b)).toMatchObject({ counted: true, unexplained: 0 });
    expect((await call('GET', '/api/stock/variance?from=2026-11-22&to=2026-11-21', undefined, { cookie: admin })).status).toBe(400);
    expect((await call('GET', '/api/stock/variance?from=2026-11-21&to=2026-11-22', undefined, { cookie: cashier })).status).toBe(403);
    await call('DELETE', `/api/orders/${o.body.id}`, undefined, { cookie: admin });
  });

  it('alerjen ve besin değeri hammaddede saklanır; geçersiz kod atılır; öneri anahtarsız kapalı', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const ing = { ...data.ingredients[2], allergens: ['gluten', 'milk', 'uydurma', 'gluten'], nutrition: { kcal: 364, protein: 10.3, fat: '', carbs: 76.3 } };
    expect((await call('PUT', `/api/ingredients/${ing.id}`, ing, { cookie: admin, headers: { 'X-Force': '1' } })).status).toBe(200);
    const back = (await call('GET', '/api/data', undefined, { cookie: admin })).body.ingredients.find((i: any) => i.id === ing.id);
    expect(back.allergens).toEqual(['gluten', 'milk']);
    expect(back.nutrition).toEqual({ kcal: 364, protein: 10.3, fat: null, carbs: 76.3 });
    // "alerjen yok" ([]) ile "girilmemiş" (null) ayrı tutulur
    expect((await call('PUT', `/api/ingredients/${ing.id}`, { ...back, allergens: [], nutrition: null }, { cookie: admin, headers: { 'X-Force': '1' } })).status).toBe(200);
    const back2 = (await call('GET', '/api/data', undefined, { cookie: admin })).body.ingredients.find((i: any) => i.id === ing.id);
    expect(back2.allergens).toEqual([]);
    expect(back2.nutrition).toBeNull();
    const log = (await call('GET', `/api/audit?entity=ingredients&entityId=${ing.id}`, undefined, { cookie: admin })).body;
    expect(log.some((l: any) => l.changes?.some((c: any) => c.f === 'Alerjenler'))).toBe(true);

    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = '';
    try {
      expect((await call('GET', '/api/ai/status', undefined, { cookie: viewer })).body).toEqual({ enabled: false });
      expect((await call('POST', '/api/ai/nutrition', { items: [{ id: ing.id, name: 'Un' }] }, { cookie: viewer })).status).toBe(403);
      expect((await call('POST', '/api/ai/nutrition', { items: [{ id: ing.id, name: 'Un' }] }, { cookie: admin })).status).toBe(503);
    } finally { process.env.ANTHROPIC_API_KEY = saved; }
  });

  it('reçete kartı, fotoğraf ve sürüm geçmişi; eski sürüm geri okunur', async () => {
    // en küçük geçerli JPEG başlığı yeterli (imza kontrolü)
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]).toString('base64');
    expect((await call('POST', '/api/images', { mimeType: 'image/jpeg', data: jpeg }, { cookie: viewer })).status).toBe(403);
    expect((await call('POST', '/api/images', { mimeType: 'image/png', data: jpeg }, { cookie: admin })).status).toBe(400);
    expect((await call('POST', '/api/images', { mimeType: 'image/svg+xml', data: jpeg }, { cookie: admin })).status).toBe(400);
    const img = (await call('POST', '/api/images', { mimeType: 'image/jpeg', data: jpeg, width: 10, height: 10 }, { cookie: admin })).body;
    expect(img.url).toMatch(/^\/api\/images\/[0-9a-f-]{36}$/);
    const got = await new Promise<http.IncomingMessage>((res) => http.get(base + img.url, { headers: { Cookie: viewer } }, (r) => { r.resume(); res(r); }));
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toBe('image/jpeg');
    expect(got.headers['x-content-type-options']).toBe('nosniff');

    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const p0 = data.products.find((p: any) => p.id === 'p2');
    const put = (v: any) => call('PUT', `/api/products/${v.id}`, v, { cookie: admin, headers: { 'X-Force': '1' } });
    const card = { steps: [{ id: 's1', text: 'Hamuru açın', imageUrl: img.url }, { id: 's2', text: '' }], prepMinutes: '10', cookMinutes: 8, serviceNote: `Sıcak servis ${Date.now()}`, description: 'Domates, peynir' };
    expect((await put({ ...p0, imageUrl: img.url, card })).status).toBe(200);
    const v2 = { ...p0, imageUrl: img.url, card, lines: p0.lines.map((l: any, k: number) => (k === 0 ? { ...l, qty: l.qty + 5 } : l)) };
    expect((await put(v2)).status).toBe(200);
    const back = (await call('GET', '/api/data', undefined, { cookie: admin })).body.products.find((p: any) => p.id === 'p2');
    // boş adım atılır, süre sayıya çevrilir
    expect(back.card).toEqual({ steps: [{ id: 's1', text: 'Hamuru açın', imageUrl: img.url }], prepMinutes: 10, cookMinutes: 8, serviceNote: card.serviceNote, description: 'Domates, peynir' });
    expect(back.imageUrl).toBe(img.url);

    const hist = (await call('GET', '/api/history/products/p2', undefined, { cookie: viewer })).body;
    expect(hist.length).toBeGreaterThanOrEqual(2);
    expect(hist[0].version).toBeGreaterThan(hist[1].version);
    expect(hist[0].changes.length).toBeGreaterThan(0);
    const old = (await call('GET', `/api/history/products/p2/${hist[1].id}`, undefined, { cookie: viewer })).body;
    expect(old.value.lines[0].qty).toBe(p0.lines[0].qty);
    expect((await call('GET', '/api/history/menus/m1', undefined, { cookie: admin })).status).toBe(400);
    expect((await call('GET', '/api/history/products/p2', undefined, { cookie: cashier })).status).toBe(403);
    // geri al: eski hali yeniden kaydet
    expect((await put({ ...back, lines: old.value.lines })).status).toBe(200);
    expect((await call('GET', '/api/history/products/p2', undefined, { cookie: admin })).body.length).toBe(hist.length + 1);
  });

  it('hazırlık: tahmin, takip edilen ara reçete üretimi, satışta ara reçete stoğundan düşme, sayım, geri alma', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const sub = data.subRecipes[0];
    const ing = data.ingredients[11].id;
    // takip kapalıyken üretim reddedilir
    const prod = (b: any) => call('POST', '/api/prep/production', b, { cookie: admin });
    const item = { subRecipeId: sub.id, qty: 2000, consumption: [{ ingredientId: ing, qty: 500 }], subConsumption: [] };
    expect((await prod({ date: '2026-11-18', items: [item] })).status).toBe(400);
    expect((await call('PUT', `/api/subRecipes/${sub.id}`, { ...sub, stockTracked: true }, { cookie: admin, headers: { 'X-Force': '1' } })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: admin })).body.subRecipes[0].stockTracked).toBe(true);
    expect((await call('POST', '/api/prep/production', { date: '2026-11-18', items: [item] }, { cookie: viewer })).status).toBe(403);
    const ingBefore = (await call('GET', '/api/stock', undefined, { cookie: admin })).body.find((r: any) => r.ingredientId === ing)?.qty ?? 0;
    expect((await prod({ date: '2026-11-18', note: 'Sabah', items: [item] })).body).toMatchObject({ produced: 1, ingredientMoves: 1 });
    const stockOf = async () => (await call('GET', '/api/prep/stock', undefined, { cookie: viewer })).body.find((r: any) => r.subRecipeId === sub.id)?.qty ?? 0;
    expect(await stockOf()).toBe(2000);
    expect((await call('GET', '/api/stock', undefined, { cookie: admin })).body.find((r: any) => r.ingredientId === ing).qty).toBe(ingBefore - 500);

    // satış ara reçete stoğundan düşer; satış silinince geri gelir
    const o = (await call('POST', '/api/orders', { date: '2026-11-18', note: '', items: [{ productId: 'p1', productName: 'Margarita', qty: 3, unitCost: 1, unitPrice: 1 }], consumption: [], subConsumption: [{ subRecipeId: sub.id, qty: 300 }] }, { cookie: admin })).body;
    expect(await stockOf()).toBe(1700);
    const orders = (await call('GET', '/api/orders?from=2026-11-18&to=2026-11-18', undefined, { cookie: admin })).body;
    expect(orders.find((x: any) => x.id === o.id).subConsumption).toEqual([{ subRecipeId: sub.id, qty: 300 }]);

    // tahmin: 7 gün sonrası için 1 haftalık ortalama
    const fc = (await call('GET', '/api/prep/forecast?date=2026-11-25&weeks=1', undefined, { cookie: viewer })).body;
    expect(fc.days).toEqual(['2026-11-18']);
    expect(fc.products.find((p: any) => p.productId === 'p1').avg).toBeGreaterThanOrEqual(3);
    expect((await call('GET', '/api/prep/forecast?date=2026-11-25', undefined, { cookie: cashier })).status).toBe(403);

    await call('DELETE', `/api/orders/${o.id}`, undefined, { cookie: admin });
    expect(await stockOf()).toBe(2000);

    // sayım ve fire
    expect((await call('POST', '/api/prep/count', { date: '2026-11-19', counts: [{ subRecipeId: sub.id, counted: 1800 }] }, { cookie: admin })).body.added).toBe(1);
    expect(await stockOf()).toBe(1800);
    expect((await call('POST', '/api/prep/waste', { date: '2026-11-19', items: [{ subRecipeId: sub.id, qty: 100 }] }, { cookie: admin })).status).toBe(200);
    expect(await stockOf()).toBe(1700);

    // üretim silinince hammadde düşümü de geri alınır
    const moves = (await call('GET', `/api/prep/moves?subRecipeId=${sub.id}`, undefined, { cookie: admin })).body;
    const pm = moves.find((m: any) => m.type === 'production');
    expect(pm).toMatchObject({ qty: 2000, note: 'Sabah', createdBy: 'Yönetici' });
    expect((await call('DELETE', `/api/prep/moves/${pm.id}`, undefined, { cookie: admin })).body.deleted).toBe(2);
    expect((await call('GET', '/api/stock', undefined, { cookie: admin })).body.find((r: any) => r.ingredientId === ing)?.qty ?? 0).toBe(ingBefore);
    expect(await stockOf()).toBe(-300);
    // kullanım hızı üretimi de sayar (sipariş önerisi)
    expect(Array.isArray((await call('GET', '/api/stock/usage', undefined, { cookie: admin })).body)).toBe(true);
    for (const m of (await call('GET', `/api/prep/moves?subRecipeId=${sub.id}`, undefined, { cookie: admin })).body) await call('DELETE', `/api/prep/moves/${m.id}`, undefined, { cookie: admin });
    await call('PUT', `/api/subRecipes/${sub.id}`, { ...sub, stockTracked: false }, { cookie: admin, headers: { 'X-Force': '1' } });
  });

  it('QR menü: girişsiz açılır, maliyet sızmaz, gizli/pasif/fiyatsız ürün çıkmaz, yanlış anahtar 404', async () => {
    const raw = (path: string) => new Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }>((res) => http.get(base + path, (r) => {
      let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode ?? 0, body: b, headers: r.headers }));
    }));
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const menu = data.menus[0];
    const items = menu.categories.flatMap((c: any) => c.items);
    const shown = data.products.find((p: any) => p.id === items[0].productId);
    const hidden = data.products.find((p: any) => p.id === items[1].productId);
    const putS = (qr: any) => call('PUT', '/api/settings', { ...data.settings, qrMenu: qr }, { cookie: admin, headers: { 'X-Force': '1' } });
    const token = 'tok' + Date.now();
    expect((await putS({ enabled: false, token, menuIds: [], title: 'Test <Lokanta>', color: '#123456' })).status).toBe(200);
    expect((await raw(`/qr/${token}/${menu.id}`)).status).toBe(404);
    expect((await putS({ enabled: true, token, menuIds: [], title: 'Test <Lokanta>', color: '#123456', footer: 'KDV dahil' })).status).toBe(200);
    // ürün yalnızca bu menüde gizlenir (menü satırı)
    const hiddenMenu = { ...menu, categories: menu.categories.map((c: any) => ({ ...c, items: c.items.map((i: any) => (i.productId === hidden.id ? { ...i, hidden: true } : i)) })) };
    expect((await call('PUT', `/api/menus/${menu.id}?sort=0`, hiddenMenu, { cookie: admin, headers: { 'X-Force': '1' } })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: admin })).body.menus[0].categories.flatMap((c: any) => c.items).find((i: any) => i.productId === hidden.id).hidden).toBe(true);
    await call('PUT', `/api/products/${shown.id}`, { ...shown, archived: false, card: { steps: [], prepMinutes: null, cookMinutes: null, serviceNote: 'GIZLI-SERVIS', description: 'Lezzetli <b>açıklama</b>', nameEn: 'EnglishName' } }, { cookie: admin, headers: { 'X-Force': '1' } });
    const r = await raw(`/qr/${token}/${menu.id}?masa=7`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/html/);
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.body).toContain('Test &lt;Lokanta&gt;');
    expect(r.body).toContain('Masa 7');
    expect(r.body).toContain(shown.name);
    expect(r.body).toContain('Lezzetli &lt;b&gt;açıklama&lt;/b&gt;');
    expect(r.body).not.toContain(hidden.name === shown.name ? '\u0000' : `<h3>${hidden.name}</h3>`);
    expect(r.body).not.toContain('GIZLI-SERVIS');
    expect(r.body).not.toMatch(/maliyet|food cost|tedarik/i);
    expect(r.body).toContain('KDV dahil');
    const en = await raw(`/qr/${token}/${menu.id}?lang=en`);
    expect(en.body).toContain('EnglishName');
    expect((await raw(`/qr/yanlis/${menu.id}`)).status).toBe(404);
    expect((await raw(`/qr/${token}/olmayan-menu`)).status).toBe(404);
    // menü seçimi: listede olmayan menü açılmaz
    if (data.menus.length > 1) {
      await putS({ enabled: true, token, menuIds: [data.menus[1].id], title: 'x', color: '#123456' });
      expect((await raw(`/qr/${token}/${menu.id}`)).status).toBe(404);
    }
    // görsel: yalnızca görünür ürünün fotoğrafı
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]).toString('base64');
    const img = (await call('POST', '/api/images', { mimeType: 'image/jpeg', data: jpeg }, { cookie: admin })).body;
    const imgId = img.url.split('/').pop();
    await putS({ enabled: true, token, menuIds: [], title: 'x', color: '#123456' });
    expect((await raw(`/qr/${token}/img/${imgId}`)).status).toBe(404);
    await call('PUT', `/api/products/${hidden.id}`, { ...hidden, imageUrl: img.url }, { cookie: admin, headers: { 'X-Force': '1' } });
    expect((await raw(`/qr/${token}/img/${imgId}`)).status).toBe(404);
    await call('PUT', `/api/products/${shown.id}`, { ...shown, imageUrl: img.url }, { cookie: admin, headers: { 'X-Force': '1' } });
    const ok = await raw(`/qr/${token}/img/${imgId}`);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toBe('image/jpeg');
    // geri al
    await call('PUT', `/api/menus/${menu.id}?sort=0`, menu, { cookie: admin, headers: { 'X-Force': '1' } });
    await call('PUT', `/api/products/${hidden.id}`, hidden, { cookie: admin, headers: { 'X-Force': '1' } });
    await call('PUT', `/api/products/${shown.id}`, shown, { cookie: admin, headers: { 'X-Force': '1' } });
    await putS({ enabled: false, token, menuIds: [], title: '', color: '#ea580c' });
  });

  it('çoklu şube: ayrı stok ve satış, transfer, şube yetkisi, merkez karşılaştırma', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const ing = data.ingredients[13].id;
    const list = (await call('GET', '/api/branches', undefined, { cookie: admin })).body;
    expect(list.current).toBe('main');
    expect(list.branches.some((b: any) => b.id === 'main')).toBe(true);
    expect((await call('POST', '/api/branches', { name: 'Kadıköy' }, { cookie: viewer })).status).toBe(403);
    const kb = (await call('POST', '/api/branches', { name: `Kadıköy ${Date.now()}`, menuId: data.menus[0].id }, { cookie: admin })).body;
    const B = { 'X-Branch': kb.id };
    const qtyIn = async (h: any = {}) => (await call('GET', '/api/stock', undefined, { cookie: admin, headers: h })).body.find((r: any) => r.ingredientId === ing)?.qty ?? 0;
    const mainBefore = await qtyIn();
    // B şubesine mal girişi ana şubeyi etkilemez
    expect((await call('POST', '/api/stock/movements', [{ date: '2026-11-21', type: 'purchase', ingredientId: ing, qty: 3000, unitPrice: 10, note: '' }], { cookie: admin, headers: B })).status).toBe(200);
    expect(await qtyIn(B)).toBe(3000);
    expect(await qtyIn()).toBe(mainBefore);
    // ana şubeden B'ye transfer
    expect((await call('POST', '/api/stock/transfer', { date: '2026-11-21', toBranch: 'main', items: [{ ingredientId: ing, qty: 1 }] }, { cookie: admin })).status).toBe(400);
    const tr = (await call('POST', '/api/stock/transfer', { date: '2026-11-21', toBranch: kb.id, note: 'takviye', items: [{ ingredientId: ing, qty: 500 }] }, { cookie: admin })).body;
    expect(tr.items).toBe(1);
    expect(await qtyIn()).toBe(mainBefore - 500);
    expect(await qtyIn(B)).toBe(3500);
    const ts = (await call('GET', '/api/stock/transfers', undefined, { cookie: admin, headers: B })).body;
    expect(ts[0]).toMatchObject({ batchId: tr.batchId, outgoing: false, otherBranch: 'main' });
    // alan şube geri alamaz, gönderen alır
    expect((await call('DELETE', `/api/stock/transfers/${tr.batchId}`, undefined, { cookie: admin, headers: B })).status).toBe(404);
    // satış şubeye yazılır; B'nin listesinde görünür, ana şubede görünmez
    const o = (await call('POST', '/api/orders', { date: '2026-11-21', note: 'B', items: [{ productId: 'p1', productName: 'Margarita', qty: 2, unitCost: 100, unitPrice: 500 }], consumption: [{ ingredientId: ing, qty: 200 }] }, { cookie: admin, headers: B })).body;
    expect(await qtyIn(B)).toBe(3300);
    expect((await call('GET', '/api/orders?from=2026-11-21&to=2026-11-21', undefined, { cookie: admin })).body.some((x: any) => x.id === o.id)).toBe(false);
    expect((await call('GET', '/api/orders?from=2026-11-21&to=2026-11-21', undefined, { cookie: admin, headers: B })).body.some((x: any) => x.id === o.id)).toBe(true);
    // başka şubenin satışı silinemez
    expect((await call('DELETE', `/api/orders/${o.id}`, undefined, { cookie: admin })).status).toBe(404);
    // şube yetkisi: kasa yalnızca B
    expect((await call('PUT', `/api/users/${ids.kasa}`, { branches: [kb.id] }, { cookie: admin })).status).toBe(200);
    expect((await call('GET', '/api/branches', undefined, { cookie: cashier })).body).toMatchObject({ current: kb.id, branches: [expect.objectContaining({ id: kb.id })] });
    expect((await call('GET', '/api/orders?from=2026-11-21&to=2026-11-21', undefined, { cookie: cashier, headers: { 'X-Branch': 'main' } })).status).toBe(403);
    expect((await call('GET', '/api/orders?from=2026-11-21&to=2026-11-21', undefined, { cookie: cashier })).body.some((x: any) => x.id === o.id)).toBe(true);
    expect((await call('PUT', `/api/users/${ids.kasa}`, { branches: null }, { cookie: admin })).status).toBe(200);
    // merkez karşılaştırma
    const cmp = (await call('GET', '/api/branches/compare?from=2026-11-21&to=2026-11-21', undefined, { cookie: viewer })).body;
    const rb = cmp.find((x: any) => x.branchId === kb.id);
    expect(rb).toMatchObject({ revenue: 1000, cost: 200, orders: 1 });
    expect(rb.ingredients.find((x: any) => x.ingredientId === ing)).toMatchObject({ purchased: 3000, transfer: 500 });
    expect((await call('GET', '/api/branches/compare?from=2026-11-21&to=2026-11-21', undefined, { cookie: cashier })).status).toBe(403);
    // yedek şubeyi korur
    const backup = (await call('GET', '/api/backup', undefined, { cookie: admin })).body;
    expect(backup.salesOrders.find((x: any) => x.id === o.id).branchId).toBe(kb.id);
    expect(backup.stockMovements.some((m: any) => m.branchId === kb.id && m.type === 'purchase')).toBe(true);
    // temizlik: transferi geri al, kayıtlı şube silinemez → pasif
    expect((await call('DELETE', `/api/stock/transfers/${tr.batchId}`, undefined, { cookie: admin })).body.deleted).toBe(2);
    expect(await qtyIn()).toBe(mainBefore);
    await call('DELETE', `/api/orders/${o.id}`, undefined, { cookie: admin, headers: B });
    expect((await call('DELETE', `/api/branches/${kb.id}`, undefined, { cookie: admin })).status).toBe(400);
    expect((await call('PUT', `/api/branches/${kb.id}`, { ...kb, active: false }, { cookie: admin })).body.active).toBe(false);
    expect((await call('PUT', '/api/branches/main', { name: 'Merkez', active: false }, { cookie: admin })).status).toBe(400);
  });

  it('bütçe: şube+ay hedefi, ilerleme ve ay sonu tahmini, sapma alarmı, kategori hedefi', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const kb = (await call('POST', '/api/branches', { name: `Bütçe ${Date.now()}` }, { cookie: admin })).body;
    const B = { 'X-Branch': kb.id };
    // Sunucu bütçede Türkiye saatini (UTC+3) kullanır; test de aynı günü almalı (CI UTC'de çalışır)
    const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    expect((await call('PUT', '/api/budget', { month, revenue: 10000 }, { cookie: viewer, headers: B })).status).toBe(403);
    expect((await call('PUT', '/api/budget', { month: '2026-13', revenue: 1 }, { cookie: admin, headers: B })).status).toBe(400);
    expect((await call('PUT', '/api/budget', { month, revenue: 100000, foodCostPct: 40, purchases: 1000 }, { cookie: admin, headers: B })).status).toBe(200);
    // ana şubede bu hedef yok
    expect((await call('GET', `/api/budget/progress?month=${month}`, undefined, { cookie: admin })).body.target?.revenue ?? null).not.toBe(100000);
    const ing = data.ingredients.find((i: any) => i.packageSize > 0);
    await call('POST', '/api/orders', { date: today, note: '', items: [{ productId: 'p1', productName: 'Margarita', qty: 10, unitCost: 30, unitPrice: 100 }], consumption: [] }, { cookie: admin, headers: B });
    await call('POST', '/api/stock/movements', [{ date: today, type: 'purchase', ingredientId: ing.id, qty: ing.packageSize * 2, unitPrice: 50, note: '' }], { cookie: admin, headers: B });
    const p = (await call('GET', `/api/budget/progress?month=${month}`, undefined, { cookie: viewer, headers: B })).body;
    expect(p.target).toEqual({ revenue: 100000, foodCostPct: 40, purchases: 1000 });
    expect(p.actual).toMatchObject({ revenue: 1000, cost: 300, foodCostPct: 30 });
    expect(p.actual.purchases).toBeCloseTo(100, 6);
    expect(p.elapsed).toBe(Number(today.slice(8)));
    expect(p.forecast.revenue).toBeCloseTo((1000 / p.elapsed) * p.daysInMonth, 6);
    expect(p.products[0]).toMatchObject({ productId: 'p1', qty: 10 });
    const list = (await call('GET', `/api/budget?year=${today.slice(0, 4)}`, undefined, { cookie: admin, headers: B })).body;
    expect(list).toEqual([{ month, revenue: 100000, foodCostPct: 40, purchases: 1000 }]);

    // alarm: ilk değerlendirme sessiz, hedef düşürülünce bildirim (ay en az 7 gün ilerlediyse)
    await call('POST', '/api/alerts/run', undefined, { cookie: admin });
    await call('PUT', '/api/budget', { month, revenue: 100000, foodCostPct: 20, purchases: 1000 }, { cookie: admin, headers: B });
    await call('POST', '/api/alerts/run', undefined, { cookie: admin });
    const notes = (await call('GET', '/api/notifications', undefined, { cookie: admin })).body.items;
    if (p.elapsed >= 7) expect(notes.some((n: any) => n.kind === 'budget' && n.title.includes(kb.name) && n.title.includes('food cost'))).toBe(true);

    // kategori hedefi menü food cost alarm eşiğini değiştirir (sunucu hesabı)
    const cat = data.menus[0].categories[0].name;
    expect((await call('PUT', '/api/settings', { ...data.settings, categoryTargets: { [cat]: 12 } }, { cookie: admin, headers: { 'X-Force': '1' } })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: admin })).body.settings.categoryTargets).toEqual({ [cat]: 12 });
    await call('PUT', '/api/settings', data.settings, { cookie: admin, headers: { 'X-Force': '1' } });
    await call('PUT', `/api/branches/${kb.id}`, { ...kb, active: false }, { cookie: admin });
  });

  it('barkod hammaddede saklanır; sayım şablonu şube bazında', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const i0 = data.ingredients[4];
    expect((await call('PUT', `/api/ingredients/${i0.id}`, { ...i0, barcodes: ['8690000123457', ' 8690000123457 ', 'x', '<script>'] }, { cookie: admin, headers: { 'X-Force': '1' } })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: admin })).body.ingredients.find((i: any) => i.id === i0.id).barcodes).toEqual(['8690000123457']);
    await call('PUT', `/api/ingredients/${i0.id}`, { ...i0, barcodes: [] }, { cookie: admin, headers: { 'X-Force': '1' } });

    const items = [{ ingredientId: data.ingredients[1].id, section: 'Soğuk oda' }, { ingredientId: data.ingredients[0].id }];
    expect((await call('POST', '/api/count-templates', { name: 'Depo', items }, { cookie: viewer })).status).toBe(403);
    expect((await call('POST', '/api/count-templates', { name: '', items }, { cookie: admin })).status).toBe(400);
    const t = (await call('POST', '/api/count-templates', { name: 'Depo turu', items }, { cookie: admin })).body;
    expect(t).toMatchObject({ name: 'Depo turu', items });
    const kb = (await call('POST', '/api/branches', { name: `Şablon ${Date.now()}` }, { cookie: admin })).body;
    expect((await call('GET', '/api/count-templates', undefined, { cookie: admin, headers: { 'X-Branch': kb.id } })).body).toEqual([]);
    expect((await call('PUT', `/api/count-templates/${t.id}`, { name: 'x', items }, { cookie: admin, headers: { 'X-Branch': kb.id } })).status).toBe(404);
    const t2 = (await call('PUT', `/api/count-templates/${t.id}`, { name: 'Depo turu 2', items: [...items].reverse() }, { cookie: admin })).body;
    expect(t2.items[0].ingredientId).toBe(data.ingredients[0].id);
    expect((await call('GET', '/api/count-templates', undefined, { cookie: viewer })).body.some((x: any) => x.id === t.id)).toBe(true);
    expect((await call('DELETE', `/api/count-templates/${t.id}`, undefined, { cookie: admin })).status).toBe(200);
    await call('PUT', `/api/branches/${kb.id}`, { ...kb, active: false }, { cookie: admin });
  });

  it('asistan: yetki, anahtarsız kapalı, gizlilik ayarı araçları kapatır, araçlar gerçek veriyle çalışır', async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = '';
    try {
      expect((await call('GET', '/api/assistant/config', undefined, { cookie: cashier })).status).toBe(403);
      const cfg = (await call('GET', '/api/assistant/config', undefined, { cookie: viewer })).body;
      expect(cfg.enabled).toBe(false);
      expect(cfg.privacy).toMatchObject({ sales: true, prices: true, stock: true, weeklyReport: false });
      expect((await call('POST', '/api/assistant/ask', { messages: [{ role: 'user', content: 'Merhaba' }] }, { cookie: viewer })).status).toBe(503);
      expect((await call('POST', '/api/assistant/ask', { messages: [] }, { cookie: viewer })).status).toBe(400);
      expect((await call('POST', '/api/assistant/reports', undefined, { cookie: viewer })).status).toBe(403);
      expect((await call('GET', '/api/assistant/reports', undefined, { cookie: viewer })).status).toBe(200);
    } finally { process.env.ANTHROPIC_API_KEY = saved; }
    // araçlar modelsiz, test ucu üzerinden (yalnızca Testing ortamında açık)
    const runTool = async (name: string, input: any) => {
      const r = await call('POST', '/api/testing/assistant-tool', { name, input }, { cookie: admin });
      if (r.status !== 200) throw new Error(r.body?.error ?? String(r.status));
      return r.body;
    };
    const runInBranch = (_b: string, fn: () => any) => fn();
    const m = await runInBranch('main', () => runTool('menu_items', { category: '' }));
    expect(m.items[0]).toMatchObject({ name: expect.any(String), link: expect.stringMatching(/^#\/urunler\//) });
    // gizlilik: fiyat kapatılınca fiyat gerektiren araçlar yok
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    await call('PUT', '/api/settings', { ...data.settings, assistant: { sales: true, prices: false, stock: true, weeklyReport: false } }, { cookie: admin, headers: { 'X-Force': '1' } });
    await expect(runInBranch('main', () => runTool('menu_items', {}))).rejects.toThrow(/kapalı/);
    await expect(runInBranch('main', () => runTool('simulate_price_change', { pct: 5 }))).rejects.toThrow(/kapalı/);
    expect((await runInBranch('main', () => runTool('low_stock', {}))).items).toBeDefined();
    await call('PUT', '/api/settings', data.settings, { cookie: admin, headers: { 'X-Force': '1' } });
  });

  it('PDF sütun şablonu: kaydedilir, yapılandırmayla gelir, geçersiz alan reddedilir', async () => {
    const tpl = { key: 'vkn:7770001234', name: 'Özkan Et', headers: [{ text: 'ürün', field: 'name' }, { text: 'kg/adet', field: 'qty' }, { text: 'br. ücret', field: 'price' }, { text: 'bedel', field: 'total' }] };
    expect((await call('PUT', '/api/invoices/pdf-templates', tpl, { cookie: viewer })).status).toBe(403);
    expect((await call('PUT', '/api/invoices/pdf-templates', { ...tpl, headers: [{ text: 'x', field: 'qty' }] }, { cookie: admin })).status).toBe(400);
    const saved = (await call('PUT', '/api/invoices/pdf-templates', { ...tpl, headers: [...tpl.headers, { text: 'y', field: 'hack' }] }, { cookie: admin })).body;
    expect(saved.headers[4]).toEqual({ text: 'y', field: 'ignore' });
    const cfg = (await call('GET', '/api/invoices/config', undefined, { cookie: admin })).body;
    expect(cfg.pdfTemplates.find((t: any) => t.key === tpl.key)).toMatchObject({ name: 'Özkan Et', headers: expect.arrayContaining([{ text: 'bedel', field: 'total' }]) });
    expect((await call('DELETE', `/api/invoices/pdf-templates/${encodeURIComponent(tpl.key)}`, undefined, { cookie: admin })).status).toBe(200);
  });

  it('mal girişi tedarikçi + fatura bilgisiyle; ürün bazlı fire birlikte silinir', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const a = data.ingredients[7].id, b = data.ingredients[8].id;
    const sup = data.suppliers[0];
    const mv = (list: any[]) => call('POST', '/api/stock/movements', list, { cookie: admin });
    const base = { date: '2026-11-20', type: 'purchase', ingredientId: a, qty: 1000, unitPrice: 40, note: '' };
    expect((await mv([{ ...base, supplierId: 'yok' }])).status).toBe(400);
    expect((await mv([{ ...base, invoiceNo: 'X1', invoiceDate: '2026-11-21' }])).status).toBe(400);
    expect((await mv([{ ...base, supplierId: sup.id, invoiceNo: 'ABC2026000123', invoiceDate: '2026-11-19' }])).status).toBe(200);
    const p = (await call('GET', `/api/stock/movements?ingredientId=${a}&type=purchase&from=2026-11-20&to=2026-11-20`, undefined, { cookie: admin })).body[0];
    expect(p).toMatchObject({ supplierId: sup.id, invoiceNo: 'ABC2026000123', invoiceDate: '2026-11-19', productId: null });

    // ürün bazlı fire: aynı batch, birini silince hepsi silinir; firede tedarikçi alanı yok sayılır
    const w = { date: '2026-11-20', type: 'waste', unitPrice: null, note: 'Ürün firesi: Margarita', productId: 'p1', productQty: 2, batchId: 'fire-test-1', supplierId: sup.id };
    expect((await mv([{ ...w, ingredientId: a, qty: -150 }, { ...w, ingredientId: b, qty: -80 }])).status).toBe(200);
    const ws = (await call('GET', '/api/stock/movements?type=waste&from=2026-11-20&to=2026-11-20', undefined, { cookie: admin })).body.filter((m: any) => m.batchId === 'fire-test-1');
    expect(ws).toHaveLength(2);
    expect(ws[0]).toMatchObject({ productId: 'p1', productQty: 2, supplierId: null });
    const backup = (await call('GET', '/api/backup', undefined, { cookie: admin })).body;
    expect(backup.stockMovements.find((m: any) => m.batchId === 'fire-test-1')).toMatchObject({ productId: 'p1', productQty: 2 });
    expect(backup.stockMovements.find((m: any) => m.invoiceNo === 'ABC2026000123')).toMatchObject({ supplierId: sup.id, invoiceDate: '2026-11-19' });
    expect((await call('DELETE', `/api/stock/movements/${ws[0].id}`, undefined, { cookie: admin })).body).toMatchObject({ deleted: 2 });
    expect((await call('GET', '/api/stock/movements?type=waste&from=2026-11-20&to=2026-11-20', undefined, { cookie: admin })).body.some((m: any) => m.batchId === 'fire-test-1')).toBe(false);
    expect((await call('DELETE', `/api/stock/movements/${p.id}`, undefined, { cookie: admin })).body).toMatchObject({ deleted: 1 });
  });

  it('satın alma siparişi: taslak → verildi → teslim alındı; stoğa girer; tüketim hızı', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const ing = data.ingredients[9];
    // tedarik süresi tedarikçide saklanır
    const sup = { ...data.suppliers[0], leadDays: 3, phone: '0532 000 00 00' };
    expect((await call('PUT', `/api/suppliers/${sup.id}`, sup, { cookie: admin, headers: { 'X-Force': '1' } })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: admin })).body.suppliers[0]).toMatchObject({ leadDays: 3, phone: '0532 000 00 00' });

    const item = { ingredientId: ing.id, name: ing.name, packages: 2, packageSize: 1000, packagePrice: 50 };
    expect((await call('POST', '/api/purchase-orders', { supplierId: sup.id, supplierName: sup.name, items: [item] }, { cookie: viewer })).status).toBe(403);
    expect((await call('POST', '/api/purchase-orders', { supplierId: sup.id, supplierName: sup.name, items: [] }, { cookie: admin })).status).toBe(400);
    const o = (await call('POST', '/api/purchase-orders', { supplierId: sup.id, supplierName: sup.name, items: [item] }, { cookie: admin })).body;
    expect(o).toMatchObject({ status: 'draft', supplierName: sup.name, createdBy: 'Yönetici' });
    expect(o.number).toBeGreaterThan(0);

    const u = (await call('PUT', `/api/purchase-orders/${o.id}`, { status: 'ordered', items: [{ ...item, packages: 3 }] }, { cookie: admin })).body;
    expect(u).toMatchObject({ status: 'ordered', items: [expect.objectContaining({ packages: 3 })] });
    expect(u.orderDate).toBeTruthy();
    expect((await call('GET', '/api/purchase-orders?status=draft,ordered', undefined, { cookie: viewer })).body.some((x: any) => x.id === o.id)).toBe(true);

    const before = (await call('GET', '/api/stock', undefined, { cookie: admin })).body.find((r: any) => r.ingredientId === ing.id)?.qty ?? 0;
    const r = (await call('POST', `/api/purchase-orders/${o.id}/receive`, { date: '2026-11-22', lines: [{ ingredientId: ing.id, receivedQty: 2500, packagePrice: 55 }] }, { cookie: admin })).body;
    expect(r.movements).toBe(1);
    expect(r.order).toMatchObject({ status: 'received', receivedDate: '2026-11-22', items: [expect.objectContaining({ receivedQty: 2500, packagePrice: 55 })] });
    const after = (await call('GET', '/api/stock', undefined, { cookie: admin })).body.find((x: any) => x.ingredientId === ing.id).qty;
    expect(after - before).toBe(2500);
    const mv = (await call('GET', `/api/stock/movements?ingredientId=${ing.id}&type=purchase`, undefined, { cookie: admin })).body[0];
    expect(mv).toMatchObject({ qty: 2500, unitPrice: 55, note: `Sipariş #${o.number} · ${sup.name}`, supplierId: sup.id });

    expect((await call('PUT', `/api/purchase-orders/${o.id}`, { note: 'x' }, { cookie: admin })).status).toBe(400);
    expect((await call('DELETE', `/api/purchase-orders/${o.id}`, undefined, { cookie: admin })).status).toBe(400);
    const o2 = (await call('POST', '/api/purchase-orders', { supplierId: null, supplierName: '', items: [item], status: 'ordered' }, { cookie: admin })).body;
    expect(o2.number).toBe(o.number + 1);
    expect((await call('PUT', `/api/purchase-orders/${o2.id}`, { status: 'received' }, { cookie: admin })).status).toBe(400);
    expect((await call('PUT', `/api/purchase-orders/${o2.id}`, { status: 'cancelled' }, { cookie: admin })).body.status).toBe('cancelled');
    expect((await call('DELETE', `/api/purchase-orders/${o2.id}`, undefined, { cookie: admin })).status).toBe(200);

    const log = (await call('GET', '/api/audit?entity=purchaseOrders', undefined, { cookie: admin })).body;
    expect(log.some((l: any) => /teslim alındı/.test(l.entityName))).toBe(true);
    expect(log.some((l: any) => l.changes?.some((c: any) => c.f === 'Durum' && c.to === 'Verildi'))).toBe(true);

    expect(Array.isArray((await call('GET', '/api/stock/usage', undefined, { cookie: viewer })).body)).toBe(true);
    expect((await call('GET', '/api/stock/usage', undefined, { cookie: cashier })).status).toBe(403);
  });

  it('fatura: anahtarsız yapay zeka kapalı; arşiv + mal girişi + hafıza; mükerrer; güvenli dosya; silme', async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = '';
    try {
      expect((await call('GET', '/api/invoices/config', undefined, { cookie: viewer })).body.ai).toBe(false);
      expect((await call('POST', '/api/invoices/extract', { mimeType: 'image/png', data: 'AAAA' }, { cookie: admin })).status).toBe(503);
    } finally { process.env.ANTHROPIC_API_KEY = saved; }

    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const ing = data.ingredients[12];
    const xml = Buffer.from('<Invoice><ID>F-1</ID></Invoice>').toString('base64');
    const body = {
      invoiceNo: 'TST2026000001', date: '2026-11-21', supplierId: null, supplierName: 'Test Tedarik', subtotal: 900, total: 990, source: 'xml',
      file: { name: 'f.xml', mimeType: 'application/xml', data: xml },
      lines: [
        { name: 'MOZZARELLA', quantity: 5, unit: 'KGM', ingredientId: ing.id, factor: 1000, baseQty: 5000, packagePrice: 180, lineTotal: 900, vatPct: 10 },
        { name: 'Taşıma', quantity: 1, unit: null, ingredientId: null, factor: null, baseQty: 0, packagePrice: null, lineTotal: 0, vatPct: 20 },
      ],
      mappings: [{ key: 'mozzarella', name: 'MOZZARELLA', ingredientId: ing.id, factor: 1000, ignored: false }, { key: 'tasima', name: 'Taşıma', ingredientId: null, factor: null, ignored: true }],
    };
    expect((await call('POST', '/api/invoices', body, { cookie: viewer })).status).toBe(403);
    const r = (await call('POST', '/api/invoices', body, { cookie: admin })).body;
    expect(r.movements).toBe(1);
    const mv = (await call('GET', `/api/stock/movements?ingredientId=${ing.id}&type=purchase`, undefined, { cookie: admin })).body[0];
    expect(mv).toMatchObject({ qty: 5000, unitPrice: 180, invoiceId: r.id, note: 'Fatura TST2026000001 · Test Tedarik', invoiceNo: 'TST2026000001', invoiceDate: body.date });

    const cfg = (await call('GET', '/api/invoices/config', undefined, { cookie: admin })).body;
    expect(cfg.mappings.find((m: any) => m.key === 'mozzarella')).toMatchObject({ ingredientId: ing.id, factor: 1000, ignored: false });
    expect(cfg.mappings.find((m: any) => m.key === 'tasima')).toMatchObject({ ignored: true });

    expect((await call('GET', '/api/invoices/find?no=TST2026000001&supplier=Test%20Tedarik', undefined, { cookie: admin })).body).toMatchObject({ id: r.id, date: '2026-11-21' });
    expect((await call('POST', '/api/invoices', body, { cookie: admin })).status).toBe(409);
    const r2 = (await call('POST', '/api/invoices', { ...body, force: true, file: { name: 'x.html', mimeType: 'text/html', data: Buffer.from('<script>alert(1)</script>').toString('base64') } }, { cookie: admin })).body;

    const list = (await call('GET', '/api/invoices', undefined, { cookie: viewer })).body;
    expect(list.filter((i: any) => i.invoiceNo === 'TST2026000001')).toHaveLength(2);
    expect(list[0]).toMatchObject({ movements: 1, source: 'xml' });

    // dosya: XML düz metin, HTML indirme olarak (sayfada çalışamaz)
    const getFile = (id: string) => new Promise<{ type: string; disp: string; body: string }>((res) => http.get(`${base}/api/invoices/${id}/file`, { headers: { Cookie: admin } }, (x) => {
      let b = ''; x.on('data', (c) => (b += c)); x.on('end', () => res({ type: String(x.headers['content-type']), disp: String(x.headers['content-disposition']), body: b }));
    }));
    const f1 = await getFile(r.id);
    expect(f1.type).toMatch(/^text\/plain/);
    expect(f1.body).toContain('<ID>F-1</ID>');
    const f2 = await getFile(r2.id);
    expect(f2.type).toBe('application/octet-stream');
    expect(f2.disp).toMatch(/^attachment/);

    const before = (await call('GET', '/api/stock', undefined, { cookie: admin })).body.find((x: any) => x.ingredientId === ing.id).qty;
    expect((await call('DELETE', `/api/invoices/${r2.id}`, undefined, { cookie: admin })).body.movements).toBe(1);
    const after = (await call('GET', '/api/stock', undefined, { cookie: admin })).body.find((x: any) => x.ingredientId === ing.id).qty;
    expect(before - after).toBe(5000);
    expect((await call('GET', '/api/audit?entity=invoices', undefined, { cookie: admin })).body.length).toBeGreaterThanOrEqual(3);
  });

  it('alarmlar: zam (etkilenen ürünlerle), düşük stok; kullanıcı bazında okundu; e-posta; tekrar yok', async () => {
    const run = async () => (await call('POST', '/api/alerts/run', undefined, { cookie: admin })).body;
    expect((await call('POST', '/api/alerts/run', undefined, { cookie: chef })).status).toBe(403);
    await run(); // ilk çalışma yalnızca durumu kaydeder
    expect((await run()).created).toBe(0);

    expect((await call('PUT', '/api/me/prefs', { email: 'yanlis', emailMode: 'instant' }, { cookie: admin })).status).toBe(400);
    const pr = (await call('PUT', '/api/me/prefs', { email: 'yonetici@example.com', emailMode: 'instant' }, { cookie: admin })).body;
    expect(pr).toMatchObject({ email: 'yonetici@example.com', emailMode: 'instant', smtp: true, kinds: ['price', 'foodcost', 'stock', 'variance', 'budget', 'insight'] });
    expect((await call('GET', '/api/me/prefs', undefined, { cookie: chef })).body.kinds).toEqual(['price', 'foodcost']);

    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const p1 = data.products.find((p: any) => p.id === 'p1');
    const ingId = p1.lines.find((l: any) => l.type === 'ingredient').refId;
    const ing = data.ingredients.find((i: any) => i.id === ingId);
    const put = (x: any) => call('PUT', `/api/ingredients/${x.id}`, x, { cookie: admin, headers: { 'X-Force': '1' } });
    expect((await put({ ...ing, packagePrice: Math.round(ing.packagePrice * 1.2 * 100) / 100 })).status).toBe(200);
    const r1 = await run();
    expect(r1.created).toBeGreaterThanOrEqual(1);

    const chefList = (await call('GET', '/api/notifications', undefined, { cookie: chef })).body;
    const n = chefList.items.find((x: any) => x.kind === 'price');
    expect(n.title).toContain(ing.name);
    expect(n.title).toMatch(/%20 zamlandı/);
    expect(n.body).toMatch(/^Etkilenen \d+ ürün/);
    expect(n.body).toMatch(/maliyet [\d.,]+ ₺ → [\d.,]+ ₺/);
    expect(n.read).toBe(false);
    expect(chefList.unread).toBeGreaterThanOrEqual(1);
    const outbox = (await call('GET', '/api/testing/outbox', undefined, { cookie: admin })).body;
    expect(outbox.some((m: any) => m.to === 'yonetici@example.com' && m.subject.includes(ing.name))).toBe(true);
    expect((await call('GET', '/api/notifications', undefined, { cookie: cashier })).body).toEqual({ items: [], unread: 0 });

    // okundu kullanıcıya özel
    await call('POST', '/api/notifications/read', { all: true }, { cookie: chef });
    expect((await call('GET', '/api/notifications', undefined, { cookie: chef })).body.unread).toBe(0);
    expect((await call('GET', '/api/notifications', undefined, { cookie: admin })).body.unread).toBeGreaterThanOrEqual(1);

    // tekrar değerlendirmede aynı bildirim üretilmez
    expect((await run()).created).toBe(0);

    // düşük stok: şubenin minimum stoğu tanımlanınca
    expect((await call('PUT', '/api/stock/min', { ingredientId: ing.id, minStock: 999999999 }, { cookie: admin })).status).toBe(200);
    await run();
    const adminList = (await call('GET', '/api/notifications', undefined, { cookie: admin })).body;
    expect(adminList.items.some((x: any) => x.kind === 'stock' && x.title.includes(ing.name) && x.link === '/siparis')).toBe(true);
    expect((await call('GET', '/api/notifications', undefined, { cookie: chef })).body.items.some((x: any) => x.kind === 'stock')).toBe(false);
    await call('PUT', '/api/stock/min', { ingredientId: ing.id, minStock: null }, { cookie: admin });
  });

  it('roller: yönetici yetkileri değiştirir, yeni rol ekler; diğerleri değiştiremez; yükseltme engellenir', async () => {
    expect((await call('GET', '/api/auth/status')).body.roles).toEqual([]); // girişsiz rol listesi verilmez
    const roleOf = (list: any[], id: string) => list.find((r) => r.id === id);
    // yalnızca yönetici
    expect((await call('PUT', '/api/roles/chef', { perms: PERMS_ALL }, { cookie: chef })).status).toBe(403);
    expect((await call('PUT', '/api/roles/admin', { perms: [] }, { cookie: admin })).status).toBe(400);
    expect((await call('DELETE', '/api/roles/admin', undefined, { cookie: admin })).status).toBe(400);

    // kasaya rapor yetkisi: rapor uçları açılır
    expect((await call('GET', '/api/stock/count-dates', undefined, { cookie: cashier })).status).toBe(403);
    let r = await call('PUT', '/api/roles/cashier', { perms: ['reports', 'orders'] }, { cookie: admin });
    expect(r.status).toBe(200);
    expect(roleOf(r.body, 'cashier')).toMatchObject({ perms: ['reports', 'orders'], customized: true });
    expect((await call('GET', '/api/stock/count-dates', undefined, { cookie: cashier })).status).toBe(200);

    // şefe kullanıcı yönetimi: kullanıcıları görür ama yönetici veremez, yöneticiye dokunamaz
    expect((await call('GET', '/api/users', undefined, { cookie: chef })).status).toBe(403);
    await call('PUT', '/api/roles/chef', { perms: ['reports', 'recipes', 'users', 'bilinmeyen'] }, { cookie: admin });
    const users = await call('GET', '/api/users', undefined, { cookie: chef });
    expect(users.status).toBe(200);
    const adminId = users.body.find((u: any) => u.username === 'admin').id;
    expect((await call('POST', '/api/users', { username: 'yeni.yonetici', role: 'admin', password: 'Gecici123' }, { cookie: chef })).status).toBe(403);
    expect((await call('PUT', `/api/users/${ids.izleyici}`, { role: 'admin' }, { cookie: chef })).status).toBe(403);
    expect((await call('PUT', `/api/users/${adminId}`, { displayName: 'X' }, { cookie: chef })).status).toBe(403);
    expect((await call('POST', `/api/users/${adminId}/password`, { password: 'Hacked1234' }, { cookie: chef })).status).toBe(403);

    // yeni rol: oluştur, kullanıcıya ver, kullanımdayken silinemez
    r = await call('POST', '/api/roles', { label: 'Vardiya sorumlusu', description: 'Sayım ve satış', perms: ['reports', 'stock', 'orders'] }, { cookie: admin });
    expect(r.status).toBe(200);
    const shift = r.body.find((x: any) => x.label === 'Vardiya sorumlusu');
    expect(shift).toMatchObject({ builtin: false, perms: ['reports', 'stock', 'orders'] });
    expect((await call('POST', '/api/roles', { label: 'vardiya SORUMLUSU', perms: [] }, { cookie: admin })).status).toBe(409);
    const u = await call('POST', '/api/users', { username: 'vardiya', role: shift.id, password: 'Gecici123' }, { cookie: admin });
    expect(u.status).toBe(200);
    expect((await call('POST', '/api/users', { username: 'gecersiz', role: 'yok_boyle', password: 'Gecici123' }, { cookie: admin })).status).toBe(400);
    expect((await call('DELETE', `/api/roles/${shift.id}`, undefined, { cookie: admin })).status).toBe(409);
    await call('PUT', `/api/users/${u.body.id}`, { role: 'viewer' }, { cookie: admin });
    r = await call('DELETE', `/api/roles/${shift.id}`, undefined, { cookie: admin });
    expect(r.status).toBe(200);
    expect(roleOf(r.body, shift.id)).toBeUndefined();

    // varsayılana döndürme ve değişiklik kaydı
    r = await call('DELETE', '/api/roles/chef', undefined, { cookie: admin });
    expect(roleOf(r.body, 'chef')).toMatchObject({ perms: ['reports', 'recipes'], customized: false });
    await call('DELETE', '/api/roles/cashier', undefined, { cookie: admin });
    expect((await call('GET', '/api/stock/count-dates', undefined, { cookie: cashier })).status).toBe(403);
    const log = (await call('GET', '/api/audit?entity=roles', undefined, { cookie: admin })).body;
    expect(log.some((e: any) => e.action === 'update' && e.entityName === 'Kasa / Servis' && e.changes.some((c: any) => c.f === 'Yetki: Maliyet ve raporları görme' && c.to === 'Var'))).toBe(true);
    expect(log.some((e: any) => e.action === 'reset' && e.entityId === 'chef')).toBe(true);
  });

  it('menü tercihleri kullanıcıya özel saklanır; boyut ve biçim sınırlı', async () => {
    expect((await call('GET', '/api/me/ui', undefined, { cookie: viewer })).body).toEqual({});
    const nav = { favorites: ['simulation', 'stock'], hidden: ['qr'], collapsed: ['admin'], groupOrder: [], itemOrder: {}, labels: { stock: 'Depo' } };
    expect((await call('PUT', '/api/me/ui', { nav }, { cookie: viewer })).status).toBe(200);
    expect((await call('GET', '/api/me/ui', undefined, { cookie: viewer })).body).toEqual({ nav });
    expect((await call('GET', '/api/me/ui', undefined, { cookie: chef })).body).toEqual({}); // başkasınınki görünmez
    expect((await call('PUT', '/api/me/ui', [1, 2], { cookie: viewer })).status).toBe(400);
    expect((await call('PUT', '/api/me/ui', { nav: { favorites: ['x'.repeat(25000)] } }, { cookie: viewer })).status).toBe(400);
  });

  it('şube bazında rol, şubeye özel menü yetkisi ve şubeye özel minimum stok', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const m1 = data.menus[0];
    // ayrı menüsü olan yeni şube
    const bMenu = { ...m1, id: `m_b${Date.now()}`, name: 'Şube Menü', categories: m1.categories.map((c: any) => ({ ...c, id: `${c.id}_b${Date.now()}` })) };
    expect((await call('PUT', `/api/menus/${bMenu.id}?sort=1`, bMenu, { cookie: admin })).status).toBe(200);
    const br = (await call('POST', '/api/branches', { name: `Beykoz ${Date.now()}`, menuId: bMenu.id }, { cookie: admin })).body;
    const B = { 'X-Branch': br.id };
    const roles = (await call('POST', '/api/roles', { label: `Şube menücüsü ${Date.now()}`, perms: ['reports', 'menus', 'stock'] }, { cookie: admin })).body;
    const menuRole = roles.find((r: any) => r.label.startsWith('Şube menücüsü')).id;
    // izleyici: varsayılan izleyici, Beykoz'da menü+stok yetkili
    expect((await call('PUT', `/api/users/${ids.izleyici}`, { branchRoles: { [br.id]: 'admin' } }, { cookie: admin })).status).toBe(400);
    const u = await call('PUT', `/api/users/${ids.izleyici}`, { branchRoles: { [br.id]: menuRole } }, { cookie: admin });
    expect(u.status).toBe(200);
    expect(u.body.branchRoles).toEqual({ [br.id]: menuRole });
    // kendi şube rolünü değiştiremez
    expect((await call('PUT', `/api/users/${ids.izleyici}`, { branchRoles: {} }, { cookie: viewer })).status).toBe(403);
    // Beykoz menüsü: seçili şube ne olursa olsun Beykoz'daki role göre düzenlenir; Merkez menüsü düzenlenemez
    const fresh = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    const bm = fresh.menus.find((m: any) => m.id === bMenu.id);
    expect((await call('PUT', `/api/menus/${bm.id}`, { ...bm, name: 'Beykoz Menü' }, { cookie: viewer, headers: { 'X-Force': '1' } })).status).toBe(200);
    expect((await call('PUT', `/api/menus/${m1.id}`, m1, { cookie: viewer, headers: { 'X-Force': '1' } })).status).toBe(403);
    // stok: Beykoz'da yetkili, Merkez'de değil
    const ing = data.ingredients[5].id;
    expect((await call('PUT', '/api/stock/min', { ingredientId: ing, minStock: 2500 }, { cookie: viewer })).status).toBe(403);
    expect((await call('PUT', '/api/stock/min', { ingredientId: ing, minStock: 2500 }, { cookie: viewer, headers: B })).status).toBe(200);
    expect((await call('GET', '/api/stock/min', undefined, { cookie: admin, headers: B })).body[ing]).toBe(2500);
    expect((await call('GET', '/api/stock/min', undefined, { cookie: admin })).body[ing]).toBeUndefined(); // Merkez etkilenmez
    expect((await call('PUT', '/api/stock/min', { ingredientId: ing, minStock: -1 }, { cookie: admin, headers: B })).status).toBe(400);
    expect((await call('PUT', '/api/stock/min', { ingredientId: ing, minStock: null }, { cookie: admin, headers: B })).body[ing]).toBeUndefined();
    // hammadde kaydı artık min. stok taşımaz (eski istemci yazsa da yok sayılır)
    expect(fresh.ingredients[5].minStock).toBeUndefined();
    // değişiklik geçmişinde şube rolü
    const log = (await call('GET', `/api/audit?entity=users&entityId=${ids.izleyici}`, undefined, { cookie: admin })).body;
    expect(log.some((e: any) => e.changes?.some((c: any) => c.f === 'Şube rolleri'))).toBe(true);
    // temizle
    await call('PUT', `/api/users/${ids.izleyici}`, { branchRoles: {} }, { cookie: admin });
    await call('DELETE', `/api/branches/${br.id}`, undefined, { cookie: admin });
  });

  it('e-posta ayarları: yalnızca yönetici; şifre geri gelmez, korunur; deneme e-postası', async () => {
    expect((await call('GET', '/api/settings/mail', undefined, { cookie: viewer })).status).toBe(403);
    expect((await call('PUT', '/api/settings/mail', { host: 'x' }, { cookie: chef })).status).toBe(403);
    const before = (await call('GET', '/api/settings/mail', undefined, { cookie: admin })).body;
    expect(before.source).toBe('env'); // test sunucusunda SMTP_HOST=json
    expect((await call('PUT', '/api/settings/mail', { host: 'json', port: 25, security: 'yanlis' }, { cookie: admin })).status).toBe(400);
    expect((await call('PUT', '/api/settings/mail', { host: 'json', port: 25, security: 'none', from: 'adres-degil' }, { cookie: admin })).status).toBe(400);
    const body = { host: 'json', port: 25, security: 'none', username: 'maliyet@example.com', password: 'Gizli-123', from: 'Maliyet <maliyet@example.com>', appUrl: 'https://maliyet.example.com/' };
    let r = await call('PUT', '/api/settings/mail', body, { cookie: admin });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ host: 'json', port: 25, security: 'none', username: 'maliyet@example.com', appUrl: 'https://maliyet.example.com', passwordSet: true, source: 'settings' });
    expect(JSON.stringify(r.body)).not.toContain('Gizli-123');
    // şifre alanı gönderilmezse eskisi kalır
    const { password: _pw, ...withoutPassword } = body;
    r = await call('PUT', '/api/settings/mail', { ...withoutPassword, port: 2525 }, { cookie: admin });
    expect(r.body).toMatchObject({ port: 2525, passwordSet: true });
    expect((await call('GET', '/api/data', undefined, { cookie: admin })).body.settings.mail).toBeUndefined();
    // deneme e-postası
    expect((await call('POST', '/api/settings/mail/test', { to: 'yanlis' }, { cookie: admin })).status).toBe(400);
    expect((await call('POST', '/api/settings/mail/test', { to: 'deneme@example.com' }, { cookie: admin })).status).toBe(200);
    const outbox = (await call('GET', '/api/testing/outbox', undefined, { cookie: admin })).body;
    expect(outbox.some((m: any) => m.to === 'deneme@example.com' && m.subject.includes('deneme'))).toBe(true);
    // değişiklik geçmişinde şifre yok
    const log = (await call('GET', '/api/audit?entity=settings&entityId=mail', undefined, { cookie: admin })).body;
    expect(log.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(log)).not.toContain('Gizli-123');
    // boş sunucu → ortam değişkenlerine dönülür
    r = await call('PUT', '/api/settings/mail', { ...withoutPassword, host: '', password: '' }, { cookie: admin });
    expect(r.body).toMatchObject({ source: 'env', passwordSet: false });
  });

  it('izleyici hiçbir şeyi değiştiremez', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: viewer })).body;
    expect((await call('PUT', '/api/products/p2', data.products[1], { cookie: viewer })).status).toBe(403);
    expect((await call('POST', '/api/stock/count', { date: '2026-11-20', counts: [] }, { cookie: viewer })).status).toBe(403);
    expect((await call('GET', '/api/users', undefined, { cookie: viewer })).status).toBe(403);
    expect((await call('POST', '/api/reset', undefined, { cookie: viewer })).status).toBe(403);
  });

  it('pasif yapılan kullanıcının oturumu kapanır; son yönetici korunur', async () => {
    expect((await call('PUT', `/api/users/${ids.izleyici}`, { active: false }, { cookie: admin })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: viewer })).status).toBe(401);
    expect((await call('POST', '/api/auth/login', { username: 'izleyici', password: 'IzleYeni123' })).status).toBe(403);
    const me = (await call('GET', '/api/auth/status', undefined, { cookie: admin })).body.user;
    expect((await call('PUT', `/api/users/${me.id}`, { role: 'viewer' }, { cookie: admin })).status).toBe(400);
  });

  it('sunucu maliyet hesabı arayüzdekiyle aynı (src/lib/calc.ts)', async () => {
    const data = (await call('GET', '/api/data', undefined, { cookie: admin })).body;
    await call('PUT', '/api/settings', { ...data.settings, assistant: { sales: true, prices: true, stock: true, weeklyReport: false } }, { cookie: admin, headers: { 'X-Force': '1' } });
    const e = new CostEngine({ ...data, settings: { ...DEFAULT_SETTINGS, ...data.settings } });
    const r = await call('POST', '/api/testing/assistant-tool', { name: 'menu_items', input: {} }, { cookie: admin });
    expect(r.body.items.length).toBeGreaterThan(10);
    for (const it of r.body.items) expect(it.cost).toBeCloseTo(Math.round(e.productCost(it.productId) * 100) / 100, 2);
    // etkilenen ürün sayısı: hammadde zammı aracındaki sayım ile istemci aynı
    const ids = new Set<string>(data.ingredients.slice(0, 5).map((i: any) => i.id));
    expect(clientAffected(data, ids).size).toBeGreaterThan(0);
  });

  it('sıfırlama verileri yeniler ama kullanıcıları ve geçmişi korur', async () => {
    const r = await call('POST', '/api/reset', undefined, { cookie: admin });
    expect(r.status).toBe(200);
    expect(r.body.products.find((p: any) => p.id === 'p1').name).toBe('Margarita');
    expect(r.body.versions['products:p1']).toBe(1);
    expect((await call('GET', '/api/data', undefined, { cookie: chef })).status).toBe(200);
    expect((await call('GET', '/api/audit', undefined, { cookie: admin })).body[0].action).toBe('reset');
  });

  it('art arda hatalı girişte geçici kilit', async () => {
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await call('POST', '/api/auth/login', { username: 'kasa', password: 'yanlis123' })).status;
    expect(last).toBe(429);
  });

  it('çıkış yapınca oturum geçersiz olur', async () => {
    expect((await call('POST', '/api/auth/logout', undefined, { cookie: chef })).status).toBe(200);
    expect((await call('GET', '/api/data', undefined, { cookie: chef })).status).toBe(401);
  });
});
