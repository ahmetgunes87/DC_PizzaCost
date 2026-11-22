import { randomUUID } from 'node:crypto';
import { T, getPool, insertMany, sql, withTx } from './db.js';
import { httpError } from './repo.js';

const ID = sql.NVarChar(64);
const DEC = sql.Decimal(19, 6);
const num = (v) => (v === null || v === undefined ? null : Number(v));
const isoDate = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ?? '');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toDate = (s) => {
  if (!DATE_RE.test(s ?? '')) throw httpError(400, `Geçersiz tarih: ${s}`);
  return new Date(`${s}T00:00:00Z`);
};
const str = (v, max) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, max));

export const MOVE_TYPES = ['sale', 'purchase', 'count', 'waste', 'adjust'];

const MOVE_COLS = [
  { name: 'Id', type: ID }, { name: 'MoveDate', type: sql.Date }, { name: 'MoveType', type: sql.NVarChar(12) },
  { name: 'IngredientId', type: ID }, { name: 'Qty', type: DEC }, { name: 'UnitPrice', type: DEC },
  { name: 'OrderId', type: ID }, { name: 'Note', type: sql.NVarChar(500) },
];
const ITEM_COLS = [
  { name: 'OrderId', type: ID }, { name: 'SortOrder', type: sql.Int }, { name: 'ProductId', type: ID },
  { name: 'ProductName', type: sql.NVarChar(200) }, { name: 'Qty', type: sql.Decimal(19, 4) },
  { name: 'UnitCost', type: DEC }, { name: 'UnitPrice', type: sql.Decimal(19, 4) },
];

async function existingIngredients(tx) {
  return new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('Ingredients')}`)).recordset.map((r) => r.Id));
}

// ------------------------------------------------------------- stok durumu
export async function stockSummary() {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT IngredientId, SUM(Qty) AS Qty, MAX(MoveDate) AS LastMove,
           SUM(CASE WHEN MoveType='sale' THEN -Qty ELSE 0 END) AS SoldQty,
           SUM(CASE WHEN MoveType='purchase' THEN Qty ELSE 0 END) AS PurchasedQty
    FROM ${T('StockMovements')} GROUP BY IngredientId`);
  return r.recordset.map((x) => ({
    ingredientId: x.IngredientId, qty: num(x.Qty), lastMove: isoDate(x.LastMove), soldQty: num(x.SoldQty), purchasedQty: num(x.PurchasedQty),
  }));
}

export async function listMovements({ ingredientId, from, to, type, limit = 500 } = {}) {
  const pool = await getPool();
  const rq = pool.request();
  const where = [];
  if (ingredientId) { rq.input('ing', ID, ingredientId); where.push('m.IngredientId=@ing'); }
  if (from) { rq.input('from', sql.Date, toDate(from)); where.push('m.MoveDate>=@from'); }
  if (to) { rq.input('to', sql.Date, toDate(to)); where.push('m.MoveDate<=@to'); }
  if (type) {
    if (!MOVE_TYPES.includes(type)) throw httpError(400, 'Geçersiz hareket türü');
    rq.input('type', sql.NVarChar(12), type); where.push('m.MoveType=@type');
  }
  rq.input('lim', sql.Int, Math.min(Math.max(Number(limit) || 500, 1), 5000));
  const r = await rq.query(`
    SELECT TOP (@lim) m.*, o.Note AS OrderNote
    FROM ${T('StockMovements')} m LEFT JOIN ${T('SalesOrders')} o ON o.Id = m.OrderId
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY m.MoveDate DESC, m.CreatedAt DESC`);
  return r.recordset.map((m) => ({
    id: m.Id, date: isoDate(m.MoveDate), type: m.MoveType, ingredientId: m.IngredientId, qty: num(m.Qty),
    unitPrice: num(m.UnitPrice), orderId: m.OrderId ?? null, note: m.Note ?? m.OrderNote ?? '',
  }));
}

/** Mal girişi / fire / düzeltme. Giriş pozitif, fire negatif olmalı. */
export function addMovements(list) {
  if (!Array.isArray(list) || !list.length) throw httpError(400, 'Hareket listesi boş');
  return withTx(async (tx) => {
    const ings = await existingIngredients(tx);
    const rows = list.map((m) => {
      if (!['purchase', 'waste', 'adjust'].includes(m.type)) throw httpError(400, `Bu türde hareket elle eklenemez: ${m.type}`);
      if (!ings.has(m.ingredientId)) throw httpError(400, `Hammadde bulunamadı: ${m.ingredientId}`);
      const q = Number(m.qty);
      if (!Number.isFinite(q) || q === 0) throw httpError(400, 'Miktar sıfır olamaz');
      if (m.type === 'purchase' && q < 0) throw httpError(400, 'Giriş miktarı pozitif olmalı');
      if (m.type === 'waste' && q > 0) throw httpError(400, 'Fire miktarı negatif olmalı');
      return [randomUUID(), toDate(m.date), m.type, m.ingredientId, q, num(m.unitPrice), null, str(m.note, 500)];
    });
    await insertMany(tx, 'StockMovements', MOVE_COLS, rows);
    return rows.length;
  });
}

/** Sayım: sayılan miktar ile sistemdeki stok farkı kadar 'count' hareketi oluşturur. */
export function stockCount({ date, note, counts }) {
  if (!Array.isArray(counts) || !counts.length) throw httpError(400, 'Sayım listesi boş');
  const d = toDate(date);
  return withTx(async (tx) => {
    const ings = await existingIngredients(tx);
    const cur = new Map((await new sql.Request(tx).query(`SELECT IngredientId, SUM(Qty) AS Q FROM ${T('StockMovements')} GROUP BY IngredientId`))
      .recordset.map((r) => [r.IngredientId, Number(r.Q)]));
    const rows = [];
    for (const c of counts) {
      if (!ings.has(c.ingredientId)) continue;
      const counted = Number(c.counted);
      if (!Number.isFinite(counted) || counted < 0) throw httpError(400, 'Sayılan miktar geçersiz');
      const diff = Math.round((counted - (cur.get(c.ingredientId) ?? 0)) * 1e6) / 1e6;
      if (diff !== 0) rows.push([randomUUID(), d, 'count', c.ingredientId, diff, null, null, str(note || 'Sayım', 500)]);
    }
    await insertMany(tx, 'StockMovements', MOVE_COLS, rows);
    return rows.length;
  });
}

export async function deleteMovement(id) {
  const pool = await getPool();
  const r = await pool.request().input('id', ID, id).query(`SELECT MoveType, OrderId FROM ${T('StockMovements')} WHERE Id=@id`);
  if (!r.recordset.length) throw httpError(404, 'Hareket bulunamadı');
  if (r.recordset[0].OrderId) throw httpError(400, 'Satış hareketleri satış girişi silinerek geri alınır');
  await pool.request().input('id', ID, id).query(`DELETE FROM ${T('StockMovements')} WHERE Id=@id`);
}

// --------------------------------------------------------- satış girişleri
export async function listOrders({ from, to, limit = 200 } = {}) {
  const pool = await getPool();
  const rq = pool.request();
  const where = [];
  if (from) { rq.input('from', sql.Date, toDate(from)); where.push('OrderDate>=@from'); }
  if (to) { rq.input('to', sql.Date, toDate(to)); where.push('OrderDate<=@to'); }
  rq.input('lim', sql.Int, Math.min(Math.max(Number(limit) || 200, 1), 2000));
  const orders = (await rq.query(`SELECT TOP (@lim) * FROM ${T('SalesOrders')} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY OrderDate DESC, CreatedAt DESC`)).recordset;
  if (!orders.length) return [];
  const ids = orders.map((o) => o.Id);
  const items = await inList(pool, `SELECT * FROM ${T('SalesOrderItems')} WHERE OrderId IN (%IDS%) ORDER BY OrderId, SortOrder`, ids);
  const moves = await inList(pool, `SELECT OrderId, IngredientId, Qty FROM ${T('StockMovements')} WHERE OrderId IN (%IDS%)`, ids);
  return orders.map((o) => ({
    id: o.Id, date: isoDate(o.OrderDate), note: o.Note ?? '', createdAt: o.CreatedAt?.toISOString?.() ?? '',
    items: items.filter((i) => i.OrderId === o.Id).map((i) => ({
      productId: i.ProductId, productName: i.ProductName, qty: num(i.Qty), unitCost: num(i.UnitCost), unitPrice: num(i.UnitPrice),
    })),
    consumption: moves.filter((m) => m.OrderId === o.Id).map((m) => ({ ingredientId: m.IngredientId, qty: -num(m.Qty) })),
  }));
}

async function inList(pool, query, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const rq = pool.request();
    part.forEach((id, k) => rq.input(`i${k}`, ID, id));
    out.push(...(await rq.query(query.replace('%IDS%', part.map((_, k) => `@i${k}`).join(',')))).recordset);
  }
  return out;
}

/**
 * Satış girişi kaydeder ve tüketimi stoktan düşer.
 * consumption: [{ ingredientId, qty }]  (pozitif; reçetelerden istemcide hesaplanır)
 */
export function createOrder(o) {
  if (!o || !Array.isArray(o.items) || !o.items.length) throw httpError(400, 'Satış girişinde ürün yok');
  const id = typeof o.id === 'string' && o.id.length <= 64 ? o.id : randomUUID();
  const d = toDate(o.date);
  return withTx(async (tx) => {
    await new sql.Request(tx).input('id', ID, id).input('d', sql.Date, d).input('n', sql.NVarChar(500), str(o.note, 500))
      .query(`INSERT INTO ${T('SalesOrders')} (Id, OrderDate, Note) VALUES (@id, @d, @n)`);
    await insertMany(tx, 'SalesOrderItems', ITEM_COLS, o.items.map((it, k) => {
      const q = Number(it.qty);
      if (!Number.isFinite(q) || q <= 0) throw httpError(400, 'Ürün adedi pozitif olmalı');
      return [id, k, String(it.productId).slice(0, 64), str(it.productName, 200) ?? '?', q, num(it.unitCost), num(it.unitPrice)];
    }));
    const ings = await existingIngredients(tx);
    const rows = (o.consumption ?? [])
      .filter((c) => ings.has(c.ingredientId) && Number(c.qty) > 0)
      .map((c, k) => [`${id}_${k}`.slice(0, 64), d, 'sale', c.ingredientId, -Number(c.qty), null, id, null]);
    await insertMany(tx, 'StockMovements', MOVE_COLS, rows);
    return { id, movements: rows.length };
  });
}

export async function deleteOrder(id) {
  const pool = await getPool();
  const r = await pool.request().input('id', ID, id).query(`DELETE FROM ${T('SalesOrders')} WHERE Id=@id; SELECT @@ROWCOUNT AS n`);
  if (!r.recordset[0].n) throw httpError(404, 'Satış girişi bulunamadı');
}

// ------------------------------------------------------- yedek / geri yükleme
export async function exportStock() {
  const pool = await getPool();
  const orders = await listOrders({ limit: 2000000 }).catch(() => []);
  const moves = (await pool.request().query(`SELECT * FROM ${T('StockMovements')} WHERE OrderId IS NULL ORDER BY MoveDate, CreatedAt`)).recordset;
  return {
    salesOrders: orders,
    stockMovements: moves.map((m) => ({
      id: m.Id, date: isoDate(m.MoveDate), type: m.MoveType, ingredientId: m.IngredientId, qty: num(m.Qty), unitPrice: num(m.UnitPrice), note: m.Note ?? '',
    })),
  };
}

/** replaceAll içinde, aynı transaction'da çağrılır */
export async function importStock(tx, { salesOrders = [], stockMovements = [] } = {}) {
  const ings = await existingIngredients(tx);
  for (const o of salesOrders) {
    await new sql.Request(tx).input('id', ID, o.id).input('d', sql.Date, toDate(o.date)).input('n', sql.NVarChar(500), str(o.note, 500))
      .query(`INSERT INTO ${T('SalesOrders')} (Id, OrderDate, Note) VALUES (@id, @d, @n)`);
    await insertMany(tx, 'SalesOrderItems', ITEM_COLS, (o.items ?? []).map((it, k) => [o.id, k, it.productId, it.productName ?? '?', num(it.qty), num(it.unitCost), num(it.unitPrice)]));
    await insertMany(tx, 'StockMovements', MOVE_COLS, (o.consumption ?? []).filter((c) => ings.has(c.ingredientId))
      .map((c, k) => [`${o.id}_${k}`.slice(0, 64), toDate(o.date), 'sale', c.ingredientId, -num(c.qty), null, o.id, null]));
  }
  await insertMany(tx, 'StockMovements', MOVE_COLS, stockMovements.filter((m) => ings.has(m.ingredientId) && MOVE_TYPES.includes(m.type) && m.type !== 'sale')
    .map((m) => [m.id || randomUUID(), toDate(m.date), m.type, m.ingredientId, num(m.qty), num(m.unitPrice), null, str(m.note, 500)]));
}
