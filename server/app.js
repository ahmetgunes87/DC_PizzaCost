import { suggestNutrition } from './nutrition.js';
import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getPool } from './db.js';
import { COLLECTIONS, httpError, loadAll, readSeed, replaceAll } from './repo.js';
import {
  addMovements, createOrder, deleteMovement, deleteOrder, deleteTransfer, exportStock, listMovements, listOrders, listTransfers, stockCount, stockSummary, transferStock,
  countDates, variance, deletePosMapping, deletePosTemplate, importPos, posConfig, posOrdersOn, savePosMappings, savePosTemplate,
} from './stock.js';
import {
  authenticate, checkRateLimit, checkSetupCode, clearFailures, createSession, createUser, destroySession, finishSetup, listUsers,
  loadSession, recordFailure, requirePerm, revokeSessions, setPassword, setupRequired, updateUser, verifyUserPassword, getUiPrefs, setUiPrefs,
} from './auth.js';
import { audit, entityLabel, getHistoryVersion, listAudit, listHistory, rebuildVersions, versionMap, versionedDelete, versionedPut } from './audit.js';
import { getImage, saveImage, sendImage } from './images.js';
import { mountQrMenu } from './qrmenu.js';
import { branchMiddleware, compareBranches, deleteBranch, listBranches, saveBranch } from './branches.js';
import { budgetProgress, listBudgets, saveBudget } from './budget.js';
import { deleteTemplate, listTemplates, saveTemplate } from './countTemplates.js';
import { TOOL_NAMES, ask, listReports, privacyOf, weeklyInsights } from './assistant.js';
import { deleteSubMove, forecast, listSubMoves, recordProduction, subCount, subStock, subWaste } from './prep.js';
import { ADMIN, COLLECTION_PERM, PERMS, PERM_LABEL, can, canIn, isRole, listRoles, roleLabel } from './perms.js';
import { minStocks, setMinStock } from './branchStock.js';
import { deleteRole, ensureRoles, saveRole } from './roles.js';
import {
  STATUS_LABEL, createPurchaseOrder, deletePurchaseOrder, listPurchaseOrders, receivePurchaseOrder, updatePurchaseOrder, usage,
} from './purchase.js';
import {
  aiEnabled, deleteInvoice, deletePdfTemplate, extractInvoice, listPdfTemplates, savePdfTemplate, findInvoice, getInvoiceFile, listInvoiceMappings, listInvoices, saveInvoice,
} from './invoice.js';
import {
  evaluateAlerts, getPrefs, listNotifications, mailEnabled, markRead, scheduleAlerts, sendTestMail, setPrefs,
} from './alerts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, '..', 'dist');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const expectedVersion = (req) => {
  const h = req.headers['if-match'];
  if (h === undefined || h === '') return undefined;
  const n = Number(String(h).replace(/"/g, ''));
  return Number.isInteger(n) && n >= 0 ? n : undefined;
};
const isForce = (req) => req.headers['x-force'] === '1';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // Cloudflare Tunnel / ters vekil arkasında doğru protokol ve IP

  // Herkese açık QR menü: giriş ve site şifresi gerektirmez; yalnızca menü verisi döner
  mountQrMenu(app, wrap);

  // Ek koruma katmanı (isteğe bağlı): BASIC_AUTH_USER/BASIC_AUTH_PASSWORD tanımlıysa tüm site şifre ister.
  if (process.env.BASIC_AUTH_USER && process.env.BASIC_AUTH_PASSWORD) {
    const expected = Buffer.from(`${process.env.BASIC_AUTH_USER}:${process.env.BASIC_AUTH_PASSWORD}`);
    app.use((req, res, next) => {
      const m = /^Basic (.+)$/.exec(req.headers.authorization ?? '');
      const given = m ? Buffer.from(Buffer.from(m[1], 'base64').toString('utf8')) : Buffer.alloc(0);
      if (given.length === expected.length && timingSafeEqual(given, expected)) return next();
      res.set('WWW-Authenticate', 'Basic realm="Maliyet Yonetimi", charset="UTF-8"').status(401).send('Giriş gerekli');
    });
  }

  app.use(express.json({ limit: '25mb' }));
  app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); next(); });

  // CSRF koruması: veri değiştiren API isteklerinde özel başlık zorunlu (başka siteler bu başlığı gönderemez)
  app.use('/api', (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.headers['x-costapp'] === '1') return next();
    next(httpError(403, 'Geçersiz istek'));
  });

  app.get('/api/health', wrap(async (_req, res) => {
    const pool = await getPool();
    await pool.request().query('SELECT 1 AS ok');
    res.json({ ok: true });
  }));

  // ------------------------------------------------------------------ kimlik doğrulama
  app.use('/api', wrap(async (req, res, next) => { await ensureRoles(); req.user = await loadSession(req, res); next(); }));

  app.get('/api/auth/status', (req, res) => res.json({
    setupRequired: setupRequired(), user: req.user ?? null, roles: req.user ? listRoles() : [],
  }));

  app.post('/api/auth/setup', wrap(async (req, res) => {
    checkSetupCode(req.body?.code);
    const user = await createUser({ ...req.body, role: 'admin', mustChangePassword: false });
    finishSetup();
    await createSession(req, res, user.id);
    await audit(null, { user, action: 'create', entity: 'users', entityId: user.id, entityName: user.username, changes: [{ f: 'İlk yönetici hesabı oluşturuldu' }] });
    res.json({ user, roles: listRoles() });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const key = `${String(req.body?.username ?? '').toLowerCase()}|${req.ip}`;
    checkRateLimit(key);
    const user = await authenticate(req.body?.username, req.body?.password);
    if (!user) { recordFailure(key); throw httpError(401, 'Kullanıcı adı veya şifre hatalı'); }
    clearFailures(key);
    await createSession(req, res, user.id);
    await audit(null, { user, action: 'login', entity: 'users', entityId: user.id, entityName: user.username });
    res.json({ user, roles: listRoles() });
  }));

  app.post('/api/auth/logout', wrap(async (req, res) => {
    await destroySession(req, res);
    if (req.user) await audit(null, { user: req.user, action: 'logout', entity: 'users', entityId: req.user.id, entityName: req.user.username });
    res.json({ ok: true });
  }));

  // giriş yapılmamışsa buradan sonrası kapalı
  app.use('/api', (req, _res, next) => (req.user ? next() : next(httpError(401, 'Oturum açmanız gerekiyor'))));

  app.post('/api/auth/change-password', wrap(async (req, res) => {
    if (!(await verifyUserPassword(req.user.id, req.body?.current))) throw httpError(400, 'Mevcut şifre hatalı');
    if (req.body?.current === req.body?.password) throw httpError(400, 'Yeni şifre eskisiyle aynı olamaz');
    await setPassword(req.user.id, req.body?.password, { mustChange: false });
    await revokeSessions(req.user.id, req);
    await audit(null, { user: req.user, action: 'password', entity: 'users', entityId: req.user.id, entityName: req.user.username, changes: [{ f: 'Kendi şifresini değiştirdi' }] });
    res.json({ ok: true });
  }));

  // geçici şifreyle giriş yapan kullanıcı önce şifresini değiştirmeli
  app.use('/api', (req, _res, next) => (req.user.mustChangePassword ? next(httpError(403, 'Önce şifrenizi değiştirmeniz gerekiyor')) : next()));
  // değişiklik yapan her başarılı istekten sonra alarmlar (kısa gecikmeyle, birleştirilerek) yeniden değerlendirilir
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && !/^\/(auth|notifications|me)\b/.test(req.path)) res.on('finish', () => { if (res.statusCode < 400) scheduleAlerts(); });
    next();
  });

  // şube bağlamı: stok, satış, sayım, hazırlık, sipariş ve fatura istekleri seçili şubede çalışır
  app.use('/api', branchMiddleware());
  app.get('/api/branches', wrap(async (req, res) => {
    const list = await listBranches();
    const allowed = req.user.branches;
    res.json({ current: req.branch, branches: list.filter((b) => !allowed || allowed.includes(b.id)) });
  }));
  app.post('/api/branches', requirePerm('settings'), wrap(async (req, res) => {
    const b = await saveBranch(null, req.body ?? {});
    await audit(null, { user: req.user, action: 'create', entity: 'settings', entityId: b.id, entityName: `Şube: ${b.name}` });
    res.json(b);
  }));
  app.put('/api/branches/:id', requirePerm('settings'), wrap(async (req, res) => {
    const b = await saveBranch(req.params.id, req.body ?? {});
    await audit(null, { user: req.user, action: 'update', entity: 'settings', entityId: b.id, entityName: `Şube: ${b.name}` });
    res.json(b);
  }));
  app.delete('/api/branches/:id', requirePerm('settings'), wrap(async (req, res) => {
    await deleteBranch(req.params.id);
    await audit(null, { user: req.user, action: 'delete', entity: 'settings', entityId: req.params.id, entityName: 'Şube silindi' });
    res.json({ ok: true });
  }));
  app.get('/api/branches/compare', wrap(async (req, res) => {
    if (!can(req.user, 'reports')) throw httpError(403, 'Bu rapor için yetkiniz yok');
    const allowed = req.user.branches;
    res.json((await compareBranches(req.query)).filter((b) => !allowed || allowed.includes(b.branchId)));
  }));

  // sistem bilgisi (yalnızca giriş yapmış kullanıcılar)
  app.get('/api/system', wrap(async (_req, res) => {
    const pool = await getPool();
    const r = await pool.request().query('SELECT @@VERSION AS v, DB_NAME() AS db');
    res.json({ database: r.recordset[0].db, server: r.recordset[0].v.split('\n')[0] });
  }));

  // ------------------------------------------------------------------ kullanıcı yönetimi
  app.get('/api/users', requirePerm('users'), wrap(async (_req, res) => res.json(await listUsers())));
  // yönetici olmayan (rolüne kullanıcı yetkisi verilmiş) biri yönetici oluşturamaz, yöneticiye dokunamaz
  const guardAdmin = async (req, targetId) => {
    if (req.user.role === ADMIN) return;
    if (req.body?.role === ADMIN) throw httpError(403, 'Yönetici rolünü yalnızca yöneticiler verebilir');
    if (targetId && (await listUsers()).find((u) => u.id === targetId)?.role === ADMIN) throw httpError(403, 'Yönetici hesaplarını yalnızca yöneticiler değiştirebilir');
  };
  app.post('/api/users', requirePerm('users'), wrap(async (req, res) => {
    await guardAdmin(req);
    const u = await createUser({ ...req.body, mustChangePassword: true });
    await audit(null, { user: req.user, action: 'user', entity: 'users', entityId: u.id, entityName: u.username, changes: [{ f: 'Kullanıcı oluşturuldu', to: `${u.displayName} · ${roleLabel(u.role)}` }] });
    res.json(u);
  }));
  app.put('/api/users/:id', requirePerm('users'), wrap(async (req, res) => {
    await guardAdmin(req, req.params.id);
    if (req.params.id === req.user.id && (req.body?.active === false || (req.body?.role && req.body.role !== (req.user.baseRole ?? req.user.role)) || req.body?.branchRoles !== undefined)) throw httpError(400, 'Kendi rolünüzü değiştiremez veya kendinizi pasif yapamazsınız');
    const { before, after } = await updateUser(req.params.id, req.body ?? {});
    const changes = [];
    if (before.displayName !== after.displayName) changes.push({ f: 'Ad', from: before.displayName, to: after.displayName });
    if (before.role !== after.role) changes.push({ f: 'Rol', from: roleLabel(before.role), to: roleLabel(after.role) });
    if (before.active !== after.active) changes.push({ f: 'Durum', from: before.active ? 'Aktif' : 'Pasif', to: after.active ? 'Aktif' : 'Pasif' });
    const brName = async (ids) => { const l = await listBranches(); return (id) => l.find((b) => b.id === id)?.name ?? id; };
    if (JSON.stringify(before.branchRoles) !== JSON.stringify(after.branchRoles)) {
      const nm = await brName();
      const fmt = (m) => Object.entries(m ?? {}).map(([b, r]) => `${nm(b)}: ${roleLabel(r)}`).join(', ') || 'Yok';
      changes.push({ f: 'Şube rolleri', from: fmt(before.branchRoles), to: fmt(after.branchRoles) });
    }
    if (JSON.stringify(before.branches) !== JSON.stringify(after.branches)) changes.push({ f: 'Şubeler', from: before.branches?.join(', ') ?? 'Tümü', to: after.branches?.join(', ') ?? 'Tümü' });
    if (changes.length) await audit(null, { user: req.user, action: 'user', entity: 'users', entityId: after.id, entityName: after.username, changes });
    res.json(after);
  }));
  app.post('/api/users/:id/password', requirePerm('users'), wrap(async (req, res) => {
    await guardAdmin(req, req.params.id);
    await setPassword(req.params.id, req.body?.password, { mustChange: true });
    await revokeSessions(req.params.id);
    await audit(null, { user: req.user, action: 'password', entity: 'users', entityId: req.params.id, changes: [{ f: 'Şifre sıfırlandı (geçici şifre)' }] });
    res.json({ ok: true });
  }));

  // ------------------------------------------------------------------ rol tanımları (yalnızca yönetici)
  const requireAdmin = (req, _res, next) => next(req.user.role === ADMIN ? undefined : httpError(403, 'Rolleri yalnızca yöneticiler düzenleyebilir'));
  const permDiff = (before, after) => {
    const b = new Set(before ?? []), a = new Set(after ?? []);
    return [
      ...PERMS.filter((p) => a.has(p) && !b.has(p)).map((p) => ({ f: `Yetki: ${PERM_LABEL[p]}`, from: 'Yok', to: 'Var' })),
      ...PERMS.filter((p) => b.has(p) && !a.has(p)).map((p) => ({ f: `Yetki: ${PERM_LABEL[p]}`, from: 'Var', to: 'Yok' })),
    ];
  };
  app.get('/api/roles', wrap(async (_req, res) => res.json(listRoles())));
  app.post('/api/roles', requireAdmin, wrap(async (req, res) => {
    const { after } = await saveRole(null, req.body ?? {});
    await audit(null, { user: req.user, action: 'create', entity: 'roles', entityId: after.id, entityName: after.label, changes: [{ f: 'Rol oluşturuldu' }, ...permDiff([], after.perms)] });
    res.json(listRoles());
  }));
  app.put('/api/roles/:id', requireAdmin, wrap(async (req, res) => {
    const { before, after } = await saveRole(req.params.id, req.body ?? {});
    const changes = permDiff(before.perms, after.perms);
    if (before.label !== after.label) changes.unshift({ f: 'Ad', from: before.label, to: after.label });
    if (before.description !== after.description) changes.push({ f: 'Açıklama', from: before.description, to: after.description });
    if (changes.length) await audit(null, { user: req.user, action: 'update', entity: 'roles', entityId: after.id, entityName: after.label, changes });
    res.json(listRoles());
  }));
  app.delete('/api/roles/:id', requireAdmin, wrap(async (req, res) => {
    if (!isRole(req.params.id)) throw httpError(404, 'Rol bulunamadı');
    const { before, after, reset } = await deleteRole(req.params.id);
    await audit(null, reset
      ? { user: req.user, action: 'reset', entity: 'roles', entityId: before.id, entityName: before.label, changes: [{ f: 'Varsayılan yetkilere döndürüldü' }, ...permDiff(before.perms, after.perms)] }
      : { user: req.user, action: 'delete', entity: 'roles', entityId: before.id, entityName: before.label });
    res.json(listRoles());
  }));

  // değişiklik geçmişi: tamamı yöneticiye; tek kaydın geçmişi herkese açık
  app.get('/api/audit', wrap(async (req, res) => {
    if (!can(req.user, 'users') && !(req.query.entity && req.query.entityId)) throw httpError(403, 'Bu işlem için yetkiniz yok');
    res.json(await listAudit(req.query));
  }));

  // ------------------------------------------------------------------ veri
  app.get('/api/data', wrap(async (_req, res) => res.json({ ...(await loadAll()), versions: await versionMap() })));

  const putSingle = (key, perm) => wrap(async (req, res) => {
    if (!can(req.user, perm)) throw httpError(403, 'Bu işlem için yetkiniz yok');
    const version = await versionedPut({ user: req.user, collection: key, value: req.body, expected: expectedVersion(req), force: isForce(req) });
    res.json({ ok: true, version });
  });
  app.put('/api/settings', putSingle('settings', 'settings'));
  app.put('/api/sales', putSingle('sales', 'settings'));
  app.put('/api/import-issues', putSingle('importIssues', 'settings'));

  app.get('/api/backup', requirePerm('data'), wrap(async (req, res) => {
    await audit(null, { user: req.user, action: 'export', entity: 'data', entityName: 'JSON yedeği indirildi' });
    res.json({ ...(await loadAll()), ...(await exportStock()) });
  }));
  app.post('/api/import', requirePerm('data'), wrap(async (req, res) => {
    await replaceAll(req.body);
    await rebuildVersions(req.user.displayName);
    await audit(null, { user: req.user, action: 'import', entity: 'data', entityName: 'Yedekten geri yüklendi', changes: [{ f: 'Ürün', to: req.body?.products?.length }, { f: 'Hammadde', to: req.body?.ingredients?.length }] });
    res.json({ ...(await loadAll()), versions: await versionMap() });
  }));
  app.post('/api/reset', requirePerm('data'), wrap(async (req, res) => {
    await replaceAll(readSeed());
    await rebuildVersions(req.user.displayName);
    await audit(null, { user: req.user, action: 'reset', entity: 'data', entityName: 'Excel başlangıç verisine sıfırlandı' });
    res.json({ ...(await loadAll()), versions: await versionMap() });
  }));

  // ---- stok
  app.get('/api/stock', wrap(async (_req, res) => res.json(await stockSummary())));
  // şubeye özel minimum stok
  app.get('/api/stock/min', wrap(async (_req, res) => res.json(await minStocks())));
  app.put('/api/stock/min', requirePerm('stock'), wrap(async (req, res) => {
    const out = await setMinStock(req.body?.ingredientId, req.body?.minStock);
    await audit(null, { user: req.user, action: 'update', entity: 'stock', entityId: req.body?.ingredientId, entityName: 'Minimum stok', changes: [{ f: req.body?.ingredientId, to: req.body?.minStock ?? null }] });
    res.json(out);
  }));
  app.get('/api/stock/movements', wrap(async (req, res) => res.json(await listMovements(req.query))));
  const MOVE = { purchase: 'Mal girişi', waste: 'Fire', adjust: 'Düzeltme', count: 'Sayım' };
  app.post('/api/stock/movements', requirePerm('stock'), wrap(async (req, res) => {
    const added = await addMovements(req.body);
    const list = Array.isArray(req.body) ? req.body : [];
    await audit(null, { user: req.user, action: 'create', entity: 'stock', entityName: `${MOVE[list[0]?.type] ?? 'Stok hareketi'} · ${added} kalem`,
      changes: list.slice(0, 50).map((m) => ({ f: m.ingredientId, to: m.qty })) });
    res.json({ added });
  }));
  app.post('/api/stock/count', requirePerm('stock'), wrap(async (req, res) => {
    const added = await stockCount(req.body ?? {});
    await audit(null, { user: req.user, action: 'create', entity: 'stock', entityName: `Sayım (${req.body?.date}) · ${added} kalemde fark` });
    res.json({ added });
  }));
  app.post('/api/stock/transfer', requirePerm('stock'), wrap(async (req, res) => {
    const r = await transferStock(req.body ?? {});
    await audit(null, { user: req.user, action: 'create', entity: 'stock', entityId: r.batchId, entityName: `Transfer → ${r.to} · ${r.items} kalem` });
    res.json(r);
  }));
  app.get('/api/stock/transfers', requirePerm('stock'), wrap(async (req, res) => res.json(await listTransfers(req.query))));
  app.delete('/api/stock/transfers/:batch', requirePerm('stock'), wrap(async (req, res) => {
    const r = await deleteTransfer(req.params.batch);
    await audit(null, { user: req.user, action: 'delete', entity: 'stock', entityId: req.params.batch, entityName: 'Transfer geri alındı' });
    res.json(r);
  }));
  app.delete('/api/stock/movements/:id', requirePerm('stock'), wrap(async (req, res) => {
    const { deleted } = await deleteMovement(req.params.id);
    await audit(null, { user: req.user, action: 'delete', entity: 'stock', entityId: req.params.id, entityName: deleted > 1 ? `Stok hareketi silindi (${deleted} kalem)` : 'Stok hareketi silindi' });
    res.json({ ok: true, deleted });
  }));

  // ---- satış girişleri
  app.get('/api/orders', wrap(async (req, res) => res.json(await listOrders(req.query))));
  app.post('/api/orders', requirePerm('orders'), wrap(async (req, res) => {
    const r = await createOrder(req.body);
    const items = req.body?.items ?? [];
    await audit(null, { user: req.user, action: 'create', entity: 'orders', entityId: r.id,
      entityName: `${req.body?.date} · ${items.length} ürün, ${items.reduce((a, i) => a + Number(i.qty || 0), 0)} adet`,
      changes: items.slice(0, 60).map((i) => ({ f: i.productName, to: i.qty })) });
    res.json(r);
  }));
  app.delete('/api/orders/:id', requirePerm('ordersDelete'), wrap(async (req, res) => {
    await deleteOrder(req.params.id);
    await audit(null, { user: req.user, action: 'delete', entity: 'orders', entityId: req.params.id, entityName: 'Satış girişi silindi (stok geri alındı)' });
    res.json({ ok: true });
  }));

  // ---- varyans (okuma; kasa dışındaki herkes)
  const notCashier = (req, _res, next) => next(can(req.user, 'reports') ? undefined : httpError(403, 'Bu rapor için yetkiniz yok'));
  app.get('/api/stock/count-dates', notCashier, wrap(async (_req, res) => res.json(await countDates())));
  app.get('/api/stock/variance', notCashier, wrap(async (req, res) => res.json(await variance(req.query))));

  // ---- satın alma siparişleri
  app.get('/api/stock/usage', notCashier, wrap(async (_req, res) => res.json(await usage())));
  app.get('/api/purchase-orders', notCashier, wrap(async (req, res) => res.json(await listPurchaseOrders(req.query))));
  const poName = (o) => `#${o.number}${o.supplierName ? ` · ${o.supplierName}` : ''} (${o.items.length} kalem)`;
  app.post('/api/purchase-orders', requirePerm('stock'), wrap(async (req, res) => {
    const o = await createPurchaseOrder(req.body ?? {}, req.user.displayName);
    await audit(null, { user: req.user, action: 'create', entity: 'purchaseOrders', entityId: o.id, entityName: `Sipariş ${poName(o)} · ${STATUS_LABEL[o.status]}`,
      changes: o.items.slice(0, 60).map((i) => ({ f: i.name, to: `${i.packages} paket` })) });
    res.json(o);
  }));
  app.put('/api/purchase-orders/:id', requirePerm('stock'), wrap(async (req, res) => {
    const { before, after } = await updatePurchaseOrder(req.params.id, req.body ?? {});
    const changes = [];
    if (before.status !== after.status) changes.push({ f: 'Durum', from: STATUS_LABEL[before.status], to: STATUS_LABEL[after.status] });
    if (req.body?.items) {
      const b = new Map(before.items.map((i) => [i.ingredientId, i]));
      for (const i of after.items) { const x = b.get(i.ingredientId); if (!x || x.packages !== i.packages) changes.push({ f: i.name, from: x ? `${x.packages} paket` : null, to: `${i.packages} paket` }); }
      for (const x of before.items) if (!after.items.some((i) => i.ingredientId === x.ingredientId)) changes.push({ f: x.name, from: `${x.packages} paket`, to: null });
    }
    if (changes.length) await audit(null, { user: req.user, action: 'update', entity: 'purchaseOrders', entityId: after.id, entityName: `Sipariş ${poName(after)}`, changes });
    res.json(after);
  }));
  app.post('/api/purchase-orders/:id/receive', requirePerm('stock'), wrap(async (req, res) => {
    const r = await receivePurchaseOrder(req.params.id, req.body ?? {});
    await audit(null, { user: req.user, action: 'update', entity: 'purchaseOrders', entityId: r.order.id, entityName: `Sipariş ${poName(r.order)} teslim alındı`,
      changes: r.order.items.map((i) => ({ f: i.name, from: i.packages * i.packageSize, to: i.receivedQty })) });
    res.json(r);
  }));
  app.delete('/api/purchase-orders/:id', requirePerm('stock'), wrap(async (req, res) => {
    await deletePurchaseOrder(req.params.id);
    await audit(null, { user: req.user, action: 'delete', entity: 'purchaseOrders', entityId: req.params.id, entityName: 'Sipariş silindi' });
    res.json({ ok: true });
  }));

  // ---- bildirimler
  app.get('/api/notifications', wrap(async (req, res) => res.json(await listNotifications(req.user, req.query))));
  app.post('/api/notifications/read', wrap(async (req, res) => { await markRead(req.user, req.body ?? {}); res.json({ ok: true }); }));
  app.get('/api/me/prefs', wrap(async (req, res) => res.json(await getPrefs(req.user))));
  app.put('/api/me/prefs', wrap(async (req, res) => res.json(await setPrefs(req.user, req.body ?? {}))));
  app.get('/api/me/ui', wrap(async (req, res) => res.json(await getUiPrefs(req.user.id))));
  app.put('/api/me/ui', wrap(async (req, res) => res.json(await setUiPrefs(req.user.id, req.body))));
  app.post('/api/me/test-email', wrap(async (req, res) => { await sendTestMail(req.user); res.json({ ok: true }); }));
  app.post('/api/alerts/run', requirePerm('users'), wrap(async (_req, res) => res.json({ created: (await evaluateAlerts()).length, smtp: mailEnabled() })));

  // ---- faturalar
  app.get('/api/invoices/config', notCashier, wrap(async (_req, res) => res.json({ ai: aiEnabled(), mappings: await listInvoiceMappings(), pdfTemplates: await listPdfTemplates() })));
  app.put('/api/invoices/pdf-templates', requirePerm('stock'), wrap(async (req, res) => res.json(await savePdfTemplate(req.body ?? {}, req.user?.displayName))));
  app.delete('/api/invoices/pdf-templates/:key', requirePerm('stock'), wrap(async (req, res) => { await deletePdfTemplate(req.params.key); res.json({ ok: true }); }));
  app.get('/api/invoices', notCashier, wrap(async (req, res) => res.json(await listInvoices(req.query))));
  app.get('/api/invoices/find', notCashier, wrap(async (req, res) => res.json(await findInvoice(String(req.query.no ?? ''), String(req.query.supplier ?? '')))));
  // ---- yapay zeka asistanı (kasa hariç; veriye salt okunur araçlarla, gizlilik ayarına göre)
  app.get('/api/assistant/config', notCashier, wrap(async (_req, res) => {
    const data = await loadAll();
    res.json({ enabled: aiEnabled(), privacy: privacyOf(data.settings), tools: TOOL_NAMES });
  }));
  app.post('/api/assistant/ask', notCashier, wrap(async (req, res) => {
    const r = await ask(req.body ?? {}, req.user);
    await audit(null, { user: req.user, action: 'create', entity: 'settings', entityName: `Asistan sorusu · ${r.tools.length} veri sorgusu`, changes: [{ f: 'Soru', to: String(req.body?.messages?.at?.(-1)?.content ?? '').slice(0, 200) }] });
    res.json(r);
  }));
  app.get('/api/assistant/reports', notCashier, wrap(async (req, res) => res.json(await listReports(req.query))));
  app.post('/api/assistant/reports', requirePerm('settings'), wrap(async (req, res) => res.json(await weeklyInsights(req.user))));

  // ---- sayım şablonları (şube bazında)
  app.get('/api/count-templates', notCashier, wrap(async (_req, res) => res.json(await listTemplates())));
  app.post('/api/count-templates', requirePerm('stock'), wrap(async (req, res) => res.json(await saveTemplate(null, req.body ?? {}, req.user?.displayName))));
  app.put('/api/count-templates/:id', requirePerm('stock'), wrap(async (req, res) => res.json(await saveTemplate(req.params.id, req.body ?? {}, req.user?.displayName))));
  app.delete('/api/count-templates/:id', requirePerm('stock'), wrap(async (req, res) => { await deleteTemplate(req.params.id); res.json({ ok: true }); }));

  // ---- bütçe ve hedefler (şube bazında)
  app.get('/api/budget', notCashier, wrap(async (req, res) => res.json(await listBudgets(req.query))));
  app.get('/api/budget/progress', notCashier, wrap(async (req, res) => res.json(await budgetProgress(req.query))));
  app.put('/api/budget', requirePerm('settings'), wrap(async (req, res) => {
    const b = await saveBudget(req.body ?? {});
    await audit(null, { user: req.user, action: 'update', entity: 'settings', entityName: `Bütçe ${b.month}`, changes: [{ f: 'Ciro hedefi', to: b.revenue }, { f: 'Food cost hedefi %', to: b.foodCostPct }, { f: 'Satın alma bütçesi', to: b.purchases }] });
    res.json(b);
  }));

  // ---- hazırlık planı ve ara reçete stoğu
  app.get('/api/prep/forecast', notCashier, wrap(async (req, res) => res.json(await forecast(req.query))));
  app.get('/api/prep/stock', notCashier, wrap(async (_req, res) => res.json(await subStock())));
  app.get('/api/prep/moves', notCashier, wrap(async (req, res) => res.json(await listSubMoves(req.query))));
  app.post('/api/prep/production', requirePerm('stock'), wrap(async (req, res) => {
    const r = await recordProduction(req.body ?? {}, req.user?.displayName);
    await audit(null, { user: req.user, action: 'create', entity: 'stock', entityName: `Ara reçete üretimi (${req.body?.date}) · ${r.produced} kalem` });
    res.json(r);
  }));
  app.post('/api/prep/count', requirePerm('stock'), wrap(async (req, res) => res.json({ added: await subCount(req.body ?? {}, req.user?.displayName) })));
  app.post('/api/prep/waste', requirePerm('stock'), wrap(async (req, res) => res.json({ added: await subWaste(req.body ?? {}, req.user?.displayName) })));
  app.delete('/api/prep/moves/:id', requirePerm('stock'), wrap(async (req, res) => {
    const r = await deleteSubMove(req.params.id);
    await audit(null, { user: req.user, action: 'delete', entity: 'stock', entityId: req.params.id, entityName: `Ara reçete hareketi silindi (${r.deleted} kayıt)` });
    res.json(r);
  }));

  // ---- reçete fotoğrafları ve sürüm geçmişi
  app.post('/api/images', requirePerm('recipes'), wrap(async (req, res) => res.json(await saveImage(req.body ?? {}, req.user?.displayName))));
  app.get('/api/images/:id', wrap(async (req, res) => sendImage(res, await getImage(req.params.id))));
  app.get('/api/history/:collection/:id', notCashier, wrap(async (req, res) => res.json(await listHistory(req.params.collection, req.params.id))));
  app.get('/api/history/:collection/:id/:version', notCashier, wrap(async (req, res) => res.json(await getHistoryVersion(req.params.collection, req.params.id, req.params.version))));

  app.get('/api/invoices/:id/file', notCashier, wrap(async (req, res) => {
    const f = await getInvoiceFile(req.params.id);
    // yalnızca PDF ve görseller tarayıcıda açılır; XML düz metin, diğerleri indirilir (yüklenen HTML/SVG çalışamaz)
    const inline = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(f.mimeType);
    const type = inline ? f.mimeType : /xml/.test(f.mimeType) ? 'text/plain; charset=utf-8' : 'application/octet-stream';
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `${inline || type.startsWith('text/') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }));
  app.get('/api/ai/status', wrap(async (_req, res) => res.json({ enabled: aiEnabled() })));
  app.post('/api/ai/nutrition', requirePerm('ingredients'), wrap(async (req, res) => res.json(await suggestNutrition(req.body?.items))));
  app.post('/api/invoices/extract', requirePerm('stock'), wrap(async (req, res) => res.json(await extractInvoice(req.body ?? {}))));
  app.post('/api/invoices', requirePerm('stock'), wrap(async (req, res) => {
    const b = req.body ?? {};
    const r = await saveInvoice(b, req.user.displayName);
    await audit(null, { user: req.user, action: 'create', entity: 'invoices', entityId: r.id,
      entityName: `Fatura ${b.invoiceNo ?? ''}${b.supplierName ? ` · ${b.supplierName}` : ''} (${r.movements} kalem stoğa girdi)`.trim(),
      changes: (b.lines ?? []).filter((l) => l.ingredientId).slice(0, 60).map((l) => ({ f: l.name, to: `${l.quantity ?? ''} ${l.unit ?? ''}`.trim() })) });
    res.json(r);
  }));
  app.delete('/api/invoices/:id', requirePerm('stock'), wrap(async (req, res) => {
    const r = await deleteInvoice(req.params.id);
    await audit(null, { user: req.user, action: 'delete', entity: 'invoices', entityId: req.params.id, entityName: `Fatura silindi (${r.movements} stok girişi geri alındı)` });
    res.json(r);
  }));

  // ---- POS aktarımı
  app.get('/api/pos/config', wrap(async (_req, res) => res.json(await posConfig())));
  app.get('/api/pos/existing', wrap(async (req, res) => res.json(await posOrdersOn(String(req.query.dates ?? '').split(',')))));
  app.put('/api/pos/mappings', requirePerm('orders'), wrap(async (req, res) => {
    await savePosMappings(Array.isArray(req.body) ? req.body : [], req.user.displayName);
    res.json({ ok: true });
  }));
  app.delete('/api/pos/mappings/:key', requirePerm('orders'), wrap(async (req, res) => {
    await deletePosMapping(req.params.key);
    res.json({ ok: true });
  }));
  app.put('/api/pos/templates/:id', requirePerm('orders'), wrap(async (req, res) => {
    await savePosTemplate(req.params.id, req.body ?? {});
    res.json({ ok: true });
  }));
  app.delete('/api/pos/templates/:id', requirePerm('orders'), wrap(async (req, res) => {
    await deletePosTemplate(req.params.id);
    res.json({ ok: true });
  }));
  app.post('/api/pos/import', requirePerm('orders'), wrap(async (req, res) => {
    const body = req.body ?? {};
    if (body.replaceIds?.length && !can(req.user, 'ordersDelete')) throw httpError(403, 'Aynı günün eski aktarımını silmek için satış silme yetkisi gerekiyor');
    const r = await importPos(body, req.user.displayName);
    const orders = body.orders ?? [];
    for (let k = 0; k < orders.length; k++) {
      const o = orders[k];
      await audit(null, { user: req.user, action: 'create', entity: 'orders', entityId: r.created[k].id,
        entityName: `POS aktarımı ${o.date} · ${o.items.length} ürün, ${o.items.reduce((a, i) => a + Number(i.qty || 0), 0)} adet${o.sourceRef ? ` (${o.sourceRef})` : ''}`,
        changes: o.items.slice(0, 60).map((i) => ({ f: i.productName, to: i.qty })) });
    }
    if (r.removed) await audit(null, { user: req.user, action: 'delete', entity: 'orders', entityName: `${r.removed} eski POS aktarımı yenisiyle değiştirildi (stok geri alındı)` });
    res.json(r);
  }));

  // ---- kayıtlar (sürüm kontrollü)
  const collPerm = (collection) => {
    if (!COLLECTIONS.includes(collection)) throw httpError(404, `Bilinmeyen koleksiyon: ${collection}`);
    return COLLECTION_PERM[collection];
  };
  /**
   * Bir şubeye bağlı menüyü değiştirme yetkisi o şubedeki role göre verilir (seçili şubeden bağımsız):
   * Beykoz'da menü yetkisi olan, Merkez'de izleyici olan biri yalnızca Beykoz menüsünü değiştirebilir.
   */
  const allowedFor = async (req, collection, id) => {
    const perm = collPerm(collection);
    if (collection !== 'menus') return can(req.user, perm);
    const owners = (await listBranches()).filter((b) => b.menuId === id).map((b) => b.id);
    if (!owners.length) return can(req.user, perm);
    const base = { ...req.user, role: req.user.baseRole ?? req.user.role };
    return owners.some((b) => canIn(base, perm, b));
  };
  app.put('/api/:collection/:id', wrap(async (req, res) => {
    const { collection, id } = req.params;
    if (!(await allowedFor(req, collection, id))) throw httpError(403, `${entityLabel(collection)} kayıtlarını değiştirme yetkiniz yok`);
    if (!req.body || req.body.id !== id) throw httpError(400, 'Gövdedeki id ile adres uyuşmuyor');
    const sort = Number(req.query.sort);
    const version = await versionedPut({ user: req.user, collection, id, value: req.body, sort: Number.isFinite(sort) ? sort : 0, expected: expectedVersion(req), force: isForce(req) });
    res.json({ ok: true, version });
  }));
  app.delete('/api/:collection/:id', wrap(async (req, res) => {
    const { collection, id } = req.params;
    if (!(await allowedFor(req, collection, id))) throw httpError(403, `${entityLabel(collection)} kayıtlarını silme yetkiniz yok`);
    await versionedDelete({ user: req.user, collection, id, expected: expectedVersion(req), force: isForce(req) });
    res.json({ ok: true });
  }));

  app.use('/api', (_req, _res, next) => next(httpError(404, 'Bulunamadı')));

  // ------------------------------------------------------------------ arayüz
  if (existsSync(DIST)) {
    const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');
    app.use(express.static(DIST, {
      index: 'index.html',
      setHeaders: (res, file) => {
        if (file.endsWith('.html') || file.endsWith('sw.js') || file.endsWith('.webmanifest')) noCache(res);
        else if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else res.setHeader('Cache-Control', 'public, max-age=3600');
      },
    }));
    app.get('*', (_req, res) => { noCache(res); res.sendFile(path.join(DIST, 'index.html')); });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error('[api]', err);
    res.status(status).json({ error: status >= 500 ? `Sunucu hatası: ${err.message}` : err.message, ...(err.details ? { details: err.details } : {}) });
  });

  return app;
}
