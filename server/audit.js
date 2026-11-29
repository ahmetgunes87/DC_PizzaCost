import { T, getPool, sql, withTx } from './db.js';
import { deleteEntityTx, httpError, loadAll, writeEntityTx, writeSingleTx } from './repo.js';

const ID = sql.NVarChar(64);
export const SINGLE = ['settings', 'sales', 'importIssues'];
const COLLS = ['ingredients', 'subRecipes', 'products', 'menus', 'toppings', 'suppliers', 'supplierItems', 'scenarios'];
const SINGLE_ID = '_';

const ENTITY_LABEL = {
  ingredients: 'Hammadde', subRecipes: 'Ara reçete', products: 'Ürün', menus: 'Menü', toppings: 'Topping', suppliers: 'Tedarikçi',
  supplierItems: 'Tedarikçi fiyatı', scenarios: 'Senaryo', settings: 'Ayarlar', sales: 'Aylık satış adetleri', importIssues: 'Veri kontrol kayıtları',
  orders: 'Satış girişi', purchaseOrders: 'Satın alma siparişi', invoices: 'Fatura', stock: 'Stok hareketi', users: 'Kullanıcı', roles: 'Rol', data: 'Tüm veri',
};
export const entityLabel = (e) => ENTITY_LABEL[e] ?? e;

// ------------------------------------------------------------------- değişiklik karşılaştırma
const FIELD_LABEL = {
  name: 'Ad', group: 'Grup', unit: 'Birim', packageSize: 'Paket miktarı', packagePrice: 'Paket fiyatı', vatPct: 'KDV %', wastePct: 'Fire %',
  supplier: 'Tedarikçi', notes: 'Not', minStock: 'Min. stok', portions: 'Porsiyon', archived: 'Pasif', hideInMenu: 'Menüde gizli',
  yieldQty: 'Çıkan miktar', yieldUnit: 'Birim', costFactor: 'Ek katsayı', price: 'Satış fiyatı', phone: 'Telefon', ingredientId: 'Bağlı hammadde',
  date: 'Tarih', imageUrl: 'Görsel', allergens: 'Alerjenler', nutrition: 'Besin değeri', card: 'Reçete kartı', stockTracked: 'Stokta takip', barcodes: 'Barkodlar',
  recommendedMultiplier: 'Tavsiye çarpanı', toppingMultiplier: 'Topping çarpanı', targetFoodCostPct: 'Hedef FC %', warningFoodCostPct: 'Uyarı eşiği %',
  currency: 'Para birimi', defaultVatPct: 'Alış KDV %', salesVatPct: 'Satış KDV %', priceIncludesVat: 'Fiyatlar KDV dahil', roundTo: 'Yuvarlama',
  businessName: 'İşletme adı',
};
const SKIP = new Set(['id', 'lines', 'line', 'priceHistory', 'updatedAt', 'categories', 'prices', 'changes', 'createdAt']);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const short = (v) => (v === null || v === undefined || v === '' ? null : typeof v === 'string' && v.length > 120 ? v.slice(0, 117) + '…' : v);

function linesDiff(before = [], after = []) {
  const out = [];
  const b = new Map(before.map((l) => [l.id, l]));
  const a = new Map(after.map((l) => [l.id, l]));
  const lbl = (l) => l.label || l.refId || 'satır';
  for (const [id, l] of a) {
    const o = b.get(id);
    if (!o) out.push({ f: 'Satır eklendi', to: `${lbl(l)}${l.type === 'fixed' ? ` ${l.amount ?? 0} ₺` : ` ${l.qty}`}` });
    else {
      if (o.qty !== l.qty) out.push({ f: `${lbl(l)}: miktar`, from: o.qty, to: l.qty });
      if (o.yieldPct !== l.yieldPct) out.push({ f: `${lbl(l)}: verim %`, from: o.yieldPct, to: l.yieldPct });
      if (o.refId !== l.refId || o.type !== l.type) out.push({ f: `${lbl(l)}: kalem değişti` });
      if ((o.amount ?? null) !== (l.amount ?? null)) out.push({ f: `${lbl(l)}: tutar`, from: o.amount, to: l.amount });
      if (o.label !== l.label) out.push({ f: 'Satır adı', from: o.label, to: l.label });
    }
  }
  for (const [id, l] of b) if (!a.has(id)) out.push({ f: 'Satır silindi', from: lbl(l) });
  const order = (xs) => xs.map((l) => l.id).filter((x) => a.has(x) && b.has(x)).join();
  if (!out.length && order(before) !== order(after)) out.push({ f: 'Satır sırası değişti' });
  return out;
}

function menuDiff(before, after, names) {
  const out = [];
  const flat = (m) => new Map((m?.categories ?? []).flatMap((c) => c.items.map((i) => [i.productId, { ...i, cat: c.name }])));
  const b = flat(before), a = flat(after);
  const n = (pid) => names.get(pid) ?? pid;
  for (const [pid, x] of a) {
    const o = b.get(pid);
    if (!o) out.push({ f: 'Ürün eklendi', to: `${n(pid)} (${x.cat})${x.price ? `, ${x.price} ₺` : ''}` });
    else {
      if (o.price !== x.price) out.push({ f: `${n(pid)}: fiyat`, from: o.price, to: x.price });
      if (o.cat !== x.cat) out.push({ f: `${n(pid)}: kategori`, from: o.cat, to: x.cat });
      if (!!o.hidden !== !!x.hidden) out.push({ f: `${n(pid)}: menüde`, from: o.hidden ? 'Gizli' : 'Görünür', to: x.hidden ? 'Gizli' : 'Görünür' });
    }
  }
  for (const [pid, o] of b) if (!a.has(pid)) out.push({ f: 'Ürün çıkarıldı', from: `${n(pid)} (${o.cat})` });
  const cats = (m) => (m?.categories ?? []).map((c) => c.name).join(' | ');
  if (cats(before) !== cats(after)) out.push({ f: 'Kategoriler', from: cats(before), to: cats(after) });
  return out;
}

/** İki kayıt hali arasındaki okunur değişiklik listesi */
export function diffEntity(collection, before, after, names = new Map()) {
  if (!before) return [];
  const out = [];
  if (collection === 'sales') return same(before, after) ? [] : [{ f: 'Aylık satış adetleri güncellendi' }];
  if (collection === 'importIssues') return [{ f: 'Kayıt sayısı', from: (before ?? []).length, to: (after ?? []).length }];
  for (const k of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    if (SKIP.has(k)) continue;
    if (!same(before?.[k], after?.[k])) out.push({ f: FIELD_LABEL[k] ?? k, from: short(before?.[k]), to: short(after?.[k]) });
  }
  if ('lines' in (after ?? {}) || 'lines' in (before ?? {})) out.push(...linesDiff(before?.lines, after?.lines));
  if (collection === 'toppings' && !same(before?.line, after?.line)) out.push(...linesDiff(before?.line ? [before.line] : [], after?.line ? [after.line] : []));
  if (collection === 'menus') out.push(...menuDiff(before, after, names));
  if (collection === 'supplierItems' && !same(before?.prices, after?.prices)) out.push({ f: 'Tedarikçi fiyatları', from: before?.prices, to: after?.prices });
  if (collection === 'scenarios' && (!same(before?.changes, after?.changes) || !same(before?.price, after?.price))) out.push({ f: 'Senaryo kuralları değişti' });
  return out;
}

export const HISTORY = new Set(['products', 'subRecipes']);

/** Sürüm listesi (en yeni önce); ilk kayıtlı sürümden önceki hal EntityVersions'taki ilk görüntü olarak eklenmez */
export async function listHistory(collection, id) {
  if (!HISTORY.has(collection)) throw httpError(400, 'Bu kayıt türünde sürüm geçmişi yok');
  const pool = await getPool();
  const r = await pool.request().input('c', sql.NVarChar(30), collection).input('i', ID, id)
    .query(`SELECT TOP 200 RowId, At, ModifiedBy, Snapshot, (SELECT COUNT(*) FROM ${T('EntityHistory')} WHERE Collection=@c AND EntityId=@i) AS Total
            FROM ${T('EntityHistory')} WHERE Collection=@c AND EntityId=@i ORDER BY RowId DESC`);
  // sürüm numarası kayıt sırasıdır (yedekten dönüşte EntityVersions sıfırlansa da geçmiş karışmaz)
  const total = r.recordset[0]?.Total ?? 0;
  const rows = r.recordset.map((x, k) => ({ version: total - k, id: x.RowId, at: x.At?.toISOString?.() ?? null, by: x.ModifiedBy ?? '', snap: JSON.parse(x.Snapshot) }));
  // her sürümün bir öncekine göre özeti
  return rows.map((x, k) => {
    const prev = rows[k + 1]?.snap;
    const changes = prev ? diffEntity(collection, prev, x.snap) : [];
    return { version: x.version, id: x.id, at: x.at, by: x.by, name: x.snap?.name ?? '', lines: x.snap?.lines?.length ?? 0, changes: changes.slice(0, 20), first: !prev && x.version === 1 };
  });
}

/** rowId: listHistory'deki id */
export async function getHistoryVersion(collection, id, rowId) {
  if (!HISTORY.has(collection)) throw httpError(400, 'Bu kayıt türünde sürüm geçmişi yok');
  const pool = await getPool();
  const r = await pool.request().input('c', sql.NVarChar(30), collection).input('i', ID, id).input('r', sql.Int, Number(rowId) || 0)
    .query(`SELECT Snapshot, At, ModifiedBy FROM ${T('EntityHistory')} WHERE Collection=@c AND EntityId=@i AND RowId=@r`);
  if (!r.recordset.length) throw httpError(404, 'Sürüm bulunamadı');
  return { id: Number(rowId), at: r.recordset[0].At?.toISOString?.() ?? null, by: r.recordset[0].ModifiedBy ?? '', value: JSON.parse(r.recordset[0].Snapshot) };
}

const nameOf = (collection, v) => (SINGLE.includes(collection) ? entityLabel(collection) : v?.name ?? null);

// ------------------------------------------------------------------- kayıt
export async function audit(txOrNull, { user, action, entity, entityId = null, entityName = null, changes = null }) {
  const run = async (tx) => {
    const r = new sql.Request(tx);
    r.input('u', ID, user?.id ?? null).input('un', sql.NVarChar(200), user ? `${user.displayName} (${user.username})` : null)
      .input('a', sql.NVarChar(20), action).input('e', sql.NVarChar(30), entity).input('ei', ID, entityId)
      .input('en', sql.NVarChar(300), entityName ? String(entityName).slice(0, 300) : null)
      .input('c', sql.NVarChar(sql.MAX), changes && (!Array.isArray(changes) || changes.length) ? JSON.stringify(changes) : null);
    await r.query(`INSERT INTO ${T('AuditLog')} (UserId, UserName, Action, Entity, EntityId, EntityName, Changes) VALUES (@u, @un, @a, @e, @ei, @en, @c)`);
  };
  if (txOrNull) return run(txOrNull);
  const pool = await getPool();
  return run(pool);
}

async function productNames(tx, ids) {
  if (!ids.length) return new Map();
  const r = new sql.Request(tx);
  ids.slice(0, 500).forEach((id, k) => r.input(`p${k}`, ID, id));
  const rows = (await r.query(`SELECT Id, Name FROM ${T('Products')} WHERE Id IN (${ids.slice(0, 500).map((_, k) => `@p${k}`).join(',')})`)).recordset;
  return new Map(rows.map((x) => [x.Id, x.Name]));
}

async function readVersion(tx, collection, id) {
  return (await new sql.Request(tx).input('c', sql.NVarChar(30), collection).input('i', ID, id)
    .query(`SELECT Version, ModifiedAt, ModifiedBy, Snapshot FROM ${T('EntityVersions')} WITH (UPDLOCK, HOLDLOCK) WHERE Collection=@c AND EntityId=@i`)).recordset[0];
}

function conflict(row) {
  const e = httpError(409, `Bu kayıt siz düzenlerken ${row.ModifiedBy ?? 'başka bir kullanıcı'} tarafından değiştirildi`);
  e.details = { modifiedBy: row.ModifiedBy, modifiedAt: row.ModifiedAt?.toISOString?.(), version: row.Version };
  return e;
}

/**
 * Sürüm kontrollü yazma + değişiklik kaydı (tek transaction).
 * expected: istemcinin bildiği sürüm (yeni kayıt için 0); undefined ise kontrol yapılmaz; force=true ise üzerine yazılır.
 */
export function versionedPut({ user, collection, id, value, sort = 0, expected, force = false }) {
  const single = SINGLE.includes(collection);
  const eid = single ? SINGLE_ID : id;
  return withTx(async (tx) => {
    const row = await readVersion(tx, collection, eid);
    const current = row?.Version ?? 0;
    if (!force && expected !== undefined && expected !== current) throw conflict(row ?? { Version: 0 });
    if (single) await writeSingleTx(tx, collection, value);
    else await writeEntityTx(tx, collection, value, sort);
    const before = row?.Snapshot ? JSON.parse(row.Snapshot) : null;
    const pids = collection === 'menus' ? [...new Set([...(before?.categories ?? []), ...(value?.categories ?? [])].flatMap((c) => c.items.map((i) => i.productId)))] : [];
    const changes = diffEntity(collection, before, value, await productNames(tx, pids));
    const version = current + 1;
    const r = new sql.Request(tx).input('c', sql.NVarChar(30), collection).input('i', ID, eid).input('v', sql.Int, version)
      .input('by', sql.NVarChar(200), user?.displayName ?? null).input('s', sql.NVarChar(sql.MAX), JSON.stringify(value));
    await r.query(`
      UPDATE ${T('EntityVersions')} SET Version=@v, ModifiedAt=SYSUTCDATETIME(), ModifiedBy=@by, Snapshot=@s WHERE Collection=@c AND EntityId=@i;
      IF @@ROWCOUNT = 0 INSERT INTO ${T('EntityVersions')} (Collection, EntityId, Version, ModifiedBy, Snapshot) VALUES (@c, @i, @v, @by, @s);`);
    // ürün ve ara reçetelerde her değişen sürüm saklanır (eski reçeteye bakma / geri alma)
    if (HISTORY.has(collection) && (!row || changes.length)) {
      // geçmiş tutulmaya başlamadan önceki hal de ilk sürüm olarak saklanır
      if (before) {
        await new sql.Request(tx).input('c', sql.NVarChar(30), collection).input('i', ID, eid).input('v', sql.Int, current)
          .input('by', sql.NVarChar(200), row.ModifiedBy ?? null).input('at', sql.DateTime2(0), row.ModifiedAt ?? null).input('s', sql.NVarChar(sql.MAX), row.Snapshot)
          .query(`IF NOT EXISTS (SELECT 1 FROM ${T('EntityHistory')} WHERE Collection=@c AND EntityId=@i)
                  INSERT INTO ${T('EntityHistory')} (Collection, EntityId, Version, At, ModifiedBy, Snapshot) VALUES (@c, @i, @v, ISNULL(@at, SYSUTCDATETIME()), @by, @s)`);
      }
      await new sql.Request(tx).input('c', sql.NVarChar(30), collection).input('i', ID, eid).input('v', sql.Int, version)
        .input('by', sql.NVarChar(200), user?.displayName ?? null).input('s', sql.NVarChar(sql.MAX), JSON.stringify(value))
        .query(`INSERT INTO ${T('EntityHistory')} (Collection, EntityId, Version, ModifiedBy, Snapshot) VALUES (@c, @i, @v, @by, @s)`);
    }
    if (!row || changes.length || force) {
      await audit(tx, { user, action: row ? 'update' : 'create', entity: collection, entityId: single ? null : id, entityName: nameOf(collection, value),
        changes: row ? (changes.length ? changes : [{ f: 'Değişiklik yok (üzerine yazıldı)' }]) : null });
    }
    return version;
  });
}

export function versionedDelete({ user, collection, id, expected, force = false }) {
  return withTx(async (tx) => {
    const row = await readVersion(tx, collection, id);
    if (!force && expected !== undefined && row && expected !== row.Version) throw conflict(row);
    await deleteEntityTx(tx, collection, id);
    await new sql.Request(tx).input('c', sql.NVarChar(30), collection).input('i', ID, id).query(`DELETE FROM ${T('EntityVersions')} WHERE Collection=@c AND EntityId=@i`);
    const snap = row?.Snapshot ? JSON.parse(row.Snapshot) : null;
    await audit(tx, { user, action: 'delete', entity: collection, entityId: id, entityName: snap?.name ?? id });
  });
}

/** Tüm sürüm kayıtlarını mevcut veriden yeniden oluşturur (ilk kurulum, yedekten dönüş, sıfırlama) */
export async function rebuildVersions(modifiedBy = null) {
  const data = await loadAll();
  return withTx(async (tx) => {
    await new sql.Request(tx).query(`DELETE FROM ${T('EntityVersions')}`);
    const rows = [];
    for (const c of COLLS) for (const x of data[c] ?? []) rows.push([c, x.id, x]);
    for (const k of SINGLE) rows.push([k, SINGLE_ID, data[k]]);
    for (let i = 0; i < rows.length; i += 400) {
      const part = rows.slice(i, i + 400);
      const r = new sql.Request(tx);
      const values = part.map(([c, id, v], k) => {
        r.input(`c${k}`, sql.NVarChar(30), c).input(`i${k}`, ID, id).input(`s${k}`, sql.NVarChar(sql.MAX), JSON.stringify(v));
        return `(@c${k}, @i${k}, 1, @by, @s${k})`;
      });
      r.input('by', sql.NVarChar(200), modifiedBy);
      await r.query(`INSERT INTO ${T('EntityVersions')} (Collection, EntityId, Version, ModifiedBy, Snapshot) VALUES ${values.join(',')}`);
    }
    return rows.length;
  });
}

export async function versionsEmpty() {
  const pool = await getPool();
  return (await pool.request().query(`SELECT COUNT(*) AS n FROM ${T('EntityVersions')}`)).recordset[0].n === 0;
}

/** İstemciye gönderilecek sürüm haritası: "products:p1" → 3, "settings" → 2 */
export async function versionMap() {
  const pool = await getPool();
  const rows = (await pool.request().query(`SELECT Collection, EntityId, Version FROM ${T('EntityVersions')}`)).recordset;
  return Object.fromEntries(rows.map((r) => [r.EntityId === SINGLE_ID ? r.Collection : `${r.Collection}:${r.EntityId}`, r.Version]));
}

// ------------------------------------------------------------------- listeleme
export async function listAudit({ entity, entityId, user, from, to, q, limit = 300 } = {}) {
  const pool = await getPool();
  const rq = pool.request();
  const where = [];
  if (entity) { rq.input('e', sql.NVarChar(30), entity); where.push('Entity=@e'); }
  if (entityId) { rq.input('ei', ID, entityId); where.push('EntityId=@ei'); }
  if (user) { rq.input('u', ID, user); where.push('UserId=@u'); }
  if (from) { rq.input('f', sql.DateTime2, new Date(`${from}T00:00:00Z`)); where.push('At>=@f'); }
  if (to) { rq.input('t', sql.DateTime2, new Date(`${to}T23:59:59Z`)); where.push('At<=@t'); }
  if (q) { rq.input('q', sql.NVarChar(200), `%${String(q).slice(0, 100)}%`); where.push('(EntityName LIKE @q OR UserName LIKE @q OR Changes LIKE @q)'); }
  rq.input('lim', sql.Int, Math.min(Math.max(Number(limit) || 300, 1), 2000));
  const rows = (await rq.query(`SELECT TOP (@lim) * FROM ${T('AuditLog')} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY At DESC, Id DESC`)).recordset;
  return rows.map((r) => ({
    id: r.Id, at: r.At.toISOString(), userId: r.UserId, userName: r.UserName, action: r.Action, entity: r.Entity, entityLabel: entityLabel(r.Entity),
    entityId: r.EntityId, entityName: r.EntityName, changes: r.Changes ? JSON.parse(r.Changes) : null,
  }));
}
