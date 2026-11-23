import { randomUUID } from 'node:crypto';
import { T, getPool, insertMany, sql, withTx } from './db.js';
import { httpError } from './repo.js';
import { branchId } from './branch.js';

const br = (rq) => rq.input('br', sql.NVarChar(64), branchId());

/**
 * Satın alma siparişleri: taslak → verildi → teslim alındı (veya iptal).
 * Teslim alınınca satırlar tek transaction'da 'purchase' stok hareketine dönüşür.
 */

const ID = sql.NVarChar(64);
const DEC = sql.Decimal(19, 6);
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const isoDate = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ?? null);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toDate = (s, field = 'tarih') => {
  if (!DATE_RE.test(s ?? '')) throw httpError(400, `Geçersiz ${field}: ${s}`);
  return new Date(`${s}T00:00:00Z`);
};
const optDate = (s) => (s ? toDate(s) : null);
const str = (v, max) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, max));

export const PO_STATUS = ['draft', 'ordered', 'received', 'cancelled'];
const STATUS_LABEL = { draft: 'Taslak', ordered: 'Verildi', received: 'Teslim alındı', cancelled: 'İptal' };

const ITEM_COLS = [
  { name: 'OrderId', type: ID }, { name: 'SortOrder', type: sql.Int }, { name: 'IngredientId', type: ID },
  { name: 'Name', type: sql.NVarChar(200) }, { name: 'Packages', type: DEC }, { name: 'PackageSize', type: DEC },
  { name: 'PackagePrice', type: sql.Decimal(19, 4) }, { name: 'ReceivedQty', type: DEC }, { name: 'Note', type: sql.NVarChar(300) },
];
const MOVE_COLS = [
  { name: 'Id', type: ID }, { name: 'MoveDate', type: sql.Date }, { name: 'MoveType', type: sql.NVarChar(12) },
  { name: 'IngredientId', type: ID }, { name: 'Qty', type: DEC }, { name: 'UnitPrice', type: DEC },
  { name: 'OrderId', type: ID }, { name: 'Note', type: sql.NVarChar(500) }, { name: 'SupplierId', type: ID },
];

function mapOrder(o, items) {
  return {
    id: o.Id, number: o.Number, supplierId: o.SupplierId ?? null, supplierName: o.SupplierName ?? '', status: o.Status,
    orderDate: isoDate(o.OrderDate), expectedDate: isoDate(o.ExpectedDate), receivedDate: isoDate(o.ReceivedDate),
    note: o.Note ?? '', createdBy: o.CreatedBy ?? '', createdAt: o.CreatedAt?.toISOString?.() ?? '',
    items: items.map((i) => ({
      ingredientId: i.IngredientId, name: i.Name, packages: num(i.Packages), packageSize: num(i.PackageSize),
      packagePrice: num(i.PackagePrice), receivedQty: num(i.ReceivedQty), note: i.Note ?? '',
    })),
  };
}

export async function listPurchaseOrders({ status, limit = 200 } = {}) {
  const pool = await getPool();
  const rq = br(pool.request()).input('lim', sql.Int, Math.min(Math.max(Number(limit) || 200, 1), 1000));
  let where = 'WHERE BranchId=@br';
  if (status) {
    const list = String(status).split(',').filter((s) => PO_STATUS.includes(s));
    if (list.length) { list.forEach((s, k) => rq.input(`s${k}`, sql.NVarChar(12), s)); where += ` AND Status IN (${list.map((_, k) => `@s${k}`).join(',')})`; }
  }
  const orders = (await rq.query(`SELECT TOP (@lim) * FROM ${T('PurchaseOrders')} ${where} ORDER BY CreatedAt DESC`)).recordset;
  if (!orders.length) return [];
  const irq = pool.request();
  orders.forEach((o, k) => irq.input(`o${k}`, ID, o.Id));
  const items = (await irq.query(`SELECT * FROM ${T('PurchaseOrderItems')} WHERE OrderId IN (${orders.map((_, k) => `@o${k}`).join(',')}) ORDER BY OrderId, SortOrder`)).recordset;
  return orders.map((o) => mapOrder(o, items.filter((i) => i.OrderId === o.Id)));
}

async function getTx(tx, id) {
  const o = (await br(new sql.Request(tx)).input('id', ID, id).query(`SELECT * FROM ${T('PurchaseOrders')} WITH (UPDLOCK) WHERE Id=@id AND BranchId=@br`)).recordset[0];
  if (!o) throw httpError(404, 'Sipariş bulunamadı');
  const items = (await new sql.Request(tx).input('id', ID, id).query(`SELECT * FROM ${T('PurchaseOrderItems')} WHERE OrderId=@id ORDER BY SortOrder`)).recordset;
  return mapOrder(o, items);
}

async function ingredientIds(tx) {
  return new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('Ingredients')}`)).recordset.map((r) => r.Id));
}

function itemRows(id, items, ings) {
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Siparişte kalem yok');
  return items.map((it, k) => {
    if (!ings.has(it.ingredientId)) throw httpError(400, `Hammadde bulunamadı: ${it.ingredientId}`);
    const p = Number(it.packages);
    if (!Number.isFinite(p) || p <= 0) throw httpError(400, 'Paket adedi pozitif olmalı');
    const size = Number(it.packageSize);
    if (!Number.isFinite(size) || size <= 0) throw httpError(400, 'Paket boyutu geçersiz');
    return [id, k, it.ingredientId, str(it.name, 200) ?? '?', p, size, num(it.packagePrice), null, str(it.note, 300)];
  });
}

/** Yeni sipariş (taslak veya doğrudan verildi) */
export function createPurchaseOrder(o, userName) {
  return withTx(async (tx) => {
    const id = randomUUID();
    const status = o.status === 'ordered' ? 'ordered' : 'draft';
    const rows = itemRows(id, o.items, await ingredientIds(tx));
    const n = (await new sql.Request(tx).query(`SELECT ISNULL(MAX(Number), 0) + 1 AS n FROM ${T('PurchaseOrders')} WITH (UPDLOCK, HOLDLOCK)`)).recordset[0].n;
    await br(new sql.Request(tx)).input('id', ID, id).input('n', sql.Int, n).input('s', ID, str(o.supplierId, 64)).input('sn', sql.NVarChar(200), str(o.supplierName, 200))
      .input('st', sql.NVarChar(12), status).input('od', sql.Date, status === 'ordered' ? toDate(o.orderDate ?? new Date().toISOString().slice(0, 10)) : optDate(o.orderDate))
      .input('ed', sql.Date, optDate(o.expectedDate)).input('note', sql.NVarChar(1000), str(o.note, 1000)).input('by', sql.NVarChar(200), str(userName, 200))
      .query(`INSERT INTO ${T('PurchaseOrders')} (Id, Number, SupplierId, SupplierName, Status, OrderDate, ExpectedDate, Note, CreatedBy, BranchId)
              VALUES (@id, @n, @s, @sn, @st, @od, @ed, @note, @by, @br)`);
    await insertMany(tx, 'PurchaseOrderItems', ITEM_COLS, rows);
    return getTx(tx, id);
  });
}

/** Taslak veya verilmiş siparişi düzenler; durum geçişi: taslak → verildi, taslak/verildi → iptal */
export function updatePurchaseOrder(id, o) {
  return withTx(async (tx) => {
    const cur = await getTx(tx, id);
    if (cur.status === 'received' || cur.status === 'cancelled') throw httpError(400, `${STATUS_LABEL[cur.status]} sipariş değiştirilemez`);
    let status = cur.status;
    if (o.status && o.status !== cur.status) {
      const ok = (cur.status === 'draft' && ['ordered', 'cancelled'].includes(o.status)) || (cur.status === 'ordered' && ['cancelled', 'draft'].includes(o.status));
      if (!ok) throw httpError(400, `Durum ${STATUS_LABEL[cur.status]} → ${STATUS_LABEL[o.status] ?? o.status} yapılamaz`);
      status = o.status;
    }
    const orderDate = status === 'ordered' && !cur.orderDate ? new Date().toISOString().slice(0, 10) : (o.orderDate ?? cur.orderDate);
    await new sql.Request(tx).input('id', ID, id).input('st', sql.NVarChar(12), status)
      .input('od', sql.Date, optDate(orderDate)).input('ed', sql.Date, optDate(o.expectedDate === undefined ? cur.expectedDate : o.expectedDate))
      .input('note', sql.NVarChar(1000), str(o.note === undefined ? cur.note : o.note, 1000))
      .query(`UPDATE ${T('PurchaseOrders')} SET Status=@st, OrderDate=@od, ExpectedDate=@ed, Note=@note WHERE Id=@id`);
    if (o.items) {
      const rows = itemRows(id, o.items, await ingredientIds(tx));
      await new sql.Request(tx).input('id', ID, id).query(`DELETE FROM ${T('PurchaseOrderItems')} WHERE OrderId=@id`);
      await insertMany(tx, 'PurchaseOrderItems', ITEM_COLS, rows);
    }
    return { before: cur, after: await getTx(tx, id) };
  });
}

/**
 * Teslim alma: her satır için gelen miktar (temel birimde) ve paket fiyatı.
 * Stok hareketi 'purchase' olarak eklenir (fiyat alanı = KDV hariç paket fiyatı).
 */
export function receivePurchaseOrder(id, { date, lines } = {}) {
  const d = toDate(date);
  return withTx(async (tx) => {
    const cur = await getTx(tx, id);
    if (cur.status !== 'ordered' && cur.status !== 'draft') throw httpError(400, `${STATUS_LABEL[cur.status]} sipariş teslim alınamaz`);
    const got = new Map((lines ?? []).map((l) => [l.ingredientId, l]));
    const moves = [];
    for (const [k, it] of cur.items.entries()) {
      const l = got.get(it.ingredientId);
      const qty = l ? Number(l.receivedQty) : it.packages * it.packageSize;
      if (!Number.isFinite(qty) || qty < 0) throw httpError(400, `Gelen miktar geçersiz: ${it.name}`);
      const price = l && l.packagePrice !== undefined ? num(l.packagePrice) : it.packagePrice;
      await new sql.Request(tx).input('id', ID, id).input('k', sql.Int, k).input('q', DEC, qty).input('p', sql.Decimal(19, 4), price)
        .query(`UPDATE ${T('PurchaseOrderItems')} SET ReceivedQty=@q, PackagePrice=@p WHERE OrderId=@id AND SortOrder=@k`);
      // birim fiyat alanı, Stok sayfasındaki mal girişiyle aynı şekilde paket fiyatıdır (KDV hariç)
      if (qty > 0) moves.push([randomUUID(), d, 'purchase', it.ingredientId, qty, price, null, `Sipariş #${cur.number}${cur.supplierName ? ` · ${cur.supplierName}` : ''}`.slice(0, 500), cur.supplierId ?? null]);
    }
    await insertMany(tx, 'StockMovements', MOVE_COLS, moves);
    await new sql.Request(tx).input('id', ID, id).input('d', sql.Date, d)
      .query(`UPDATE ${T('PurchaseOrders')} SET Status='received', ReceivedDate=@d, OrderDate=ISNULL(OrderDate, @d) WHERE Id=@id`);
    return { order: await getTx(tx, id), movements: moves.length };
  });
}

export async function deletePurchaseOrder(id) {
  const pool = await getPool();
  const r = await br(pool.request()).input('id', ID, id).query(`SELECT Status FROM ${T('PurchaseOrders')} WHERE Id=@id AND BranchId=@br`);
  if (!r.recordset.length) throw httpError(404, 'Sipariş bulunamadı');
  if (r.recordset[0].Status === 'received') throw httpError(400, 'Teslim alınmış sipariş silinemez (stok hareketlerini Stok sayfasından düzeltin)');
  await pool.request().input('id', ID, id).query(`DELETE FROM ${T('PurchaseOrders')} WHERE Id=@id`);
}

/** Hammadde başına son 7/14/28 günlük tüketim (satış + fire + ara reçete üretimi), temel birimde */
export async function usage() {
  const pool = await getPool();
  const r = await br(pool.request()).query(`
    DECLARE @t DATE = CAST(SYSUTCDATETIME() AS DATE);
    SELECT IngredientId,
      -SUM(CASE WHEN MoveDate > DATEADD(day, -7, @t) THEN Qty ELSE 0 END) AS D7,
      -SUM(CASE WHEN MoveDate > DATEADD(day, -14, @t) THEN Qty ELSE 0 END) AS D14,
      -SUM(Qty) AS D28,
      MIN(MoveDate) AS FirstUse
    FROM ${T('StockMovements')}
    WHERE BranchId=@br AND MoveType IN ('sale','waste','prep') AND MoveDate > DATEADD(day, -28, @t) AND MoveDate <= @t
    GROUP BY IngredientId`);
  return r.recordset.map((x) => ({ ingredientId: x.IngredientId, d7: num(x.D7), d14: num(x.D14), d28: num(x.D28), firstUse: isoDate(x.FirstUse) }));
}

export { STATUS_LABEL };
