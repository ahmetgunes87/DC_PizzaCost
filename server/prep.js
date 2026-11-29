import { randomUUID } from 'node:crypto';
import { T, getPool, insertMany, sql, withTx } from './db.js';
import { httpError } from './repo.js';
import { SUB_COLS, trackedSubs } from './stock.js';
import { branchId } from './branch.js';

const br = (rq) => rq.input('br', sql.NVarChar(64), branchId());

/**
 * Hazırlık (prep) planı: satış tahmini, ara reçete stoğu, üretim kaydı.
 * Ara reçete miktarları çıkış biriminde (yieldUnit) tutulur.
 */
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
const MOVE_COLS = [
  { name: 'Id', type: ID }, { name: 'MoveDate', type: sql.Date }, { name: 'MoveType', type: sql.NVarChar(12) },
  { name: 'IngredientId', type: ID }, { name: 'Qty', type: DEC }, { name: 'Note', type: sql.NVarChar(500) }, { name: 'BatchId', type: ID },
];
export const SUB_MOVE_TYPES = ['production', 'sale', 'use', 'count', 'waste'];

/**
 * Beklenen satış: hedef günden geriye doğru aynı haftanın günlerinin (7, 14, … gün önce) ortalaması.
 * Satış girişi olmayan günler ortalamaya katılmaz (ör. kapalı gün veya takip öncesi).
 */
export async function forecast({ date, weeks = 4 } = {}) {
  const d = toDate(date);
  const w = Math.min(Math.max(Number(weeks) || 4, 1), 12);
  const days = Array.from({ length: w }, (_, k) => new Date(d.getTime() - (k + 1) * 7 * 86400000));
  const pool = await getPool();
  const rq = br(pool.request());
  days.forEach((x, k) => rq.input(`d${k}`, sql.Date, x));
  const r = await rq.query(`
    SELECT o.OrderDate, i.ProductId, MAX(i.ProductName) AS Name, SUM(i.Qty) AS Qty
    FROM ${T('SalesOrderItems')} i JOIN ${T('SalesOrders')} o ON o.Id = i.OrderId
    WHERE o.BranchId=@br AND o.OrderDate IN (${days.map((_, k) => `@d${k}`).join(',')})
    GROUP BY o.OrderDate, i.ProductId`);
  const withSales = [...new Set(r.recordset.map((x) => isoDate(x.OrderDate)))].sort();
  const by = new Map();
  for (const x of r.recordset) {
    const e = by.get(x.ProductId) ?? { productId: x.ProductId, name: x.Name, total: 0, samples: {} };
    e.total += Number(x.Qty);
    e.samples[isoDate(x.OrderDate)] = Number(x.Qty);
    by.set(x.ProductId, e);
  }
  const n = withSales.length;
  return {
    date: isoDate(d), weekday: d.getUTCDay(), weeks: w, days: days.map(isoDate), daysWithSales: withSales,
    products: [...by.values()].map((e) => ({ productId: e.productId, name: e.name, avg: n ? e.total / n : 0, samples: e.samples })),
  };
}

/** Takip edilen ara reçetelerin stoğu (çıkış biriminde) */
export async function subStock() {
  const pool = await getPool();
  const r = await br(pool.request()).query(`
    SELECT SubRecipeId, SUM(Qty) AS Qty, MAX(MoveDate) AS LastMove,
           MAX(CASE WHEN MoveType='production' THEN MoveDate END) AS LastProduction
    FROM ${T('SubStockMovements')} WHERE BranchId=@br GROUP BY SubRecipeId`);
  return r.recordset.map((x) => ({ subRecipeId: x.SubRecipeId, qty: num(x.Qty), lastMove: isoDate(x.LastMove), lastProduction: x.LastProduction ? isoDate(x.LastProduction) : null }));
}

export async function listSubMoves({ subRecipeId, from, to, limit = 500 } = {}) {
  const pool = await getPool();
  const rq = br(pool.request());
  const where = ['BranchId=@br'];
  if (subRecipeId) { rq.input('s', ID, subRecipeId); where.push('SubRecipeId=@s'); }
  if (from) { rq.input('f', sql.Date, toDate(from)); where.push('MoveDate>=@f'); }
  if (to) { rq.input('t', sql.Date, toDate(to)); where.push('MoveDate<=@t'); }
  rq.input('lim', sql.Int, Math.min(Math.max(Number(limit) || 500, 1), 5000));
  const r = await rq.query(`SELECT * FROM ${T('SubStockMovements')} WHERE ${where.join(' AND ')} ORDER BY MoveDate DESC, CreatedAt DESC LIMIT @lim`);
  return r.recordset.map((m) => ({
    id: m.Id, date: isoDate(m.MoveDate), type: m.MoveType, subRecipeId: m.SubRecipeId, qty: num(m.Qty), orderId: m.OrderId ?? null,
    batchId: m.BatchId ?? null, note: m.Note ?? '', createdBy: m.CreatedBy ?? '',
  }));
}

/**
 * Üretim kaydı: her kalem için ara reçete stoğu artar; reçetedeki hammaddeler ('prep') ve takip edilen iç ara reçeteler ('use') düşer.
 * items: [{ subRecipeId, qty, consumption: [{ingredientId, qty}], subConsumption: [{subRecipeId, qty}] }] — tüketim istemcide reçeteden hesaplanır.
 */
export function recordProduction({ date, note, items } = {}, userName) {
  const d = toDate(date);
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Üretim listesi boş');
  return withTx(async (tx) => {
    const tracked = await trackedSubs(tx);
    const ings = new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('Ingredients')}`)).recordset.map((r) => r.Id));
    const subRows = [], ingRows = [];
    for (const it of items) {
      const q = Number(it.qty);
      if (!tracked.has(it.subRecipeId)) throw httpError(400, 'Bu ara reçete stokta takip edilmiyor (ara reçete sayfasında "Stokta takip et")');
      if (!Number.isFinite(q) || q <= 0) throw httpError(400, 'Üretim miktarı pozitif olmalı');
      const batch = randomUUID();
      const n = str(note, 500);
      subRows.push([randomUUID(), d, 'production', it.subRecipeId, q, null, batch, n, str(userName, 200)]);
      for (const c of it.consumption ?? []) {
        if (ings.has(c.ingredientId) && Number(c.qty) > 0) ingRows.push([randomUUID(), d, 'prep', c.ingredientId, -Number(c.qty), n ?? 'Ara reçete üretimi', batch]);
      }
      for (const c of it.subConsumption ?? []) {
        if (tracked.has(c.subRecipeId) && c.subRecipeId !== it.subRecipeId && Number(c.qty) > 0) subRows.push([randomUUID(), d, 'use', c.subRecipeId, -Number(c.qty), null, batch, n, str(userName, 200)]);
      }
    }
    await insertMany(tx, 'SubStockMovements', SUB_COLS, subRows);
    await insertMany(tx, 'StockMovements', MOVE_COLS, ingRows);
    return { produced: items.length, ingredientMoves: ingRows.length };
  });
}

/** Ara reçete sayımı (sayılan − mevcut farkı) ve fire */
export function subCount({ date, note, counts } = {}, userName) {
  const d = toDate(date);
  if (!Array.isArray(counts) || !counts.length) throw httpError(400, 'Sayım listesi boş');
  return withTx(async (tx) => {
    const tracked = await trackedSubs(tx);
    const cur = new Map((await br(new sql.Request(tx)).query(`SELECT SubRecipeId, SUM(Qty) AS Q FROM ${T('SubStockMovements')} WHERE BranchId=@br GROUP BY SubRecipeId`)).recordset.map((r) => [r.SubRecipeId, Number(r.Q)]));
    const rows = [];
    for (const c of counts) {
      if (!tracked.has(c.subRecipeId)) continue;
      const counted = Number(c.counted);
      if (!Number.isFinite(counted) || counted < 0) throw httpError(400, 'Sayılan miktar geçersiz');
      const diff = Math.round((counted - (cur.get(c.subRecipeId) ?? 0)) * 1e6) / 1e6;
      rows.push([randomUUID(), d, 'count', c.subRecipeId, diff, null, null, str(note || 'Sayım', 500), str(userName, 200)]);
    }
    await insertMany(tx, 'SubStockMovements', SUB_COLS, rows);
    return rows.length;
  });
}

export function subWaste({ date, note, items } = {}, userName) {
  const d = toDate(date);
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Fire listesi boş');
  return withTx(async (tx) => {
    const tracked = await trackedSubs(tx);
    const rows = items.map((it) => {
      const q = Number(it.qty);
      if (!tracked.has(it.subRecipeId)) throw httpError(400, 'Bu ara reçete stokta takip edilmiyor');
      if (!Number.isFinite(q) || q <= 0) throw httpError(400, 'Fire miktarı pozitif olmalı');
      return [randomUUID(), d, 'waste', it.subRecipeId, -q, null, null, str(note, 500), str(userName, 200)];
    });
    await insertMany(tx, 'SubStockMovements', SUB_COLS, rows);
    return rows.length;
  });
}

/** Hareketi siler; üretimde aynı kaydın hammadde düşümleri de geri alınır */
export async function deleteSubMove(id) {
  const pool = await getPool();
  const r = await br(pool.request()).input('id', ID, id).query(`SELECT MoveType, OrderId, BatchId FROM ${T('SubStockMovements')} WHERE Id=@id AND BranchId=@br`);
  if (!r.recordset.length) throw httpError(404, 'Hareket bulunamadı');
  if (r.recordset[0].OrderId) throw httpError(400, 'Satış hareketleri satış girişi silinerek geri alınır');
  const b = r.recordset[0].BatchId;
  const d = await withTx(async (tx) => {
    const a = await new sql.Request(tx).input('id', ID, id).input('b', ID, b)
      .query(`DELETE FROM ${T('SubStockMovements')} WHERE Id=@id OR (@b IS NOT NULL AND BatchId=@b AND OrderId IS NULL)`);
    const m = b ? await new sql.Request(tx).input('b', ID, b).query(`DELETE FROM ${T('StockMovements')} WHERE BatchId=@b AND MoveType='prep'`) : { rowsAffected: [0] };
    return a.rowsAffected[0] + m.rowsAffected[0];
  });
  return { deleted: d };
}
