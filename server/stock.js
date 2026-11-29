import { randomUUID } from 'node:crypto';
import { T, getPool, insertMany, sql, withTx } from './db.js';
import { httpError } from './repo.js';
import { MAIN, branchId, runInBranch } from './branch.js';

/** İsteğin şubesini @br parametresi olarak ekler */
const br = (rq) => rq.input('br', sql.NVarChar(64), branchId());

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

export const MOVE_TYPES = ['sale', 'purchase', 'count', 'waste', 'adjust', 'prep', 'transfer'];

const MOVE_COLS = [
  { name: 'Id', type: ID }, { name: 'MoveDate', type: sql.Date }, { name: 'MoveType', type: sql.NVarChar(12) },
  { name: 'IngredientId', type: ID }, { name: 'Qty', type: DEC }, { name: 'UnitPrice', type: DEC },
  { name: 'OrderId', type: ID }, { name: 'Note', type: sql.NVarChar(500) },
];
/** Elle eklenen hareketler: tedarikçi/fatura (mal girişi) ve ürün (ürün bazlı fire) bilgisiyle */
const FULL_COLS = [
  ...MOVE_COLS.filter((c) => c.name !== 'OrderId'),
  { name: 'SupplierId', type: ID }, { name: 'InvoiceNo', type: sql.NVarChar(100) }, { name: 'InvoiceDate', type: sql.Date },
  { name: 'ProductId', type: ID }, { name: 'ProductQty', type: sql.Decimal(19, 4) }, { name: 'BatchId', type: ID },
];
const optDate = (s) => (s ? toDate(s) : null);
/** FULL_COLS sırasıyla bir satır */
const fullRow = (id, m, q) => {
  const purchase = m.type === 'purchase';
  const product = m.type === 'waste' && m.productId;
  return [
    id, toDate(m.date), m.type, m.ingredientId, q, num(m.unitPrice), str(m.note, 500),
    purchase ? str(m.supplierId, 64) : null, purchase ? str(m.invoiceNo, 100) : null, purchase ? optDate(m.invoiceDate) : null,
    product ? str(m.productId, 64) : null, product && Number(m.productQty) > 0 ? Number(m.productQty) : null, str(m.batchId, 64),
  ];
};
const ITEM_COLS = [
  { name: 'OrderId', type: ID }, { name: 'SortOrder', type: sql.Int }, { name: 'ProductId', type: ID },
  { name: 'ProductName', type: sql.NVarChar(200) }, { name: 'Qty', type: sql.Decimal(19, 4) },
  { name: 'UnitCost', type: DEC }, { name: 'UnitPrice', type: sql.Decimal(19, 4) },
  { name: 'ListPrice', type: sql.Decimal(19, 4) }, { name: 'Discount', type: sql.Decimal(19, 4) }, { name: 'CompQty', type: sql.Decimal(19, 4) },
];
const SOURCES = ['manual', 'pos'];
const itemRow = (orderId, it, k) => [
  orderId, k, String(it.productId).slice(0, 64), str(it.productName, 200) ?? '?', Number(it.qty), num(it.unitCost), num(it.unitPrice),
  num(it.listPrice), num(it.discount), num(it.compQty),
];

export const SUB_COLS = [
  { name: 'Id', type: ID }, { name: 'MoveDate', type: sql.Date }, { name: 'MoveType', type: sql.NVarChar(12) },
  { name: 'SubRecipeId', type: ID }, { name: 'Qty', type: DEC }, { name: 'OrderId', type: ID },
  { name: 'BatchId', type: ID }, { name: 'Note', type: sql.NVarChar(500) }, { name: 'CreatedBy', type: sql.NVarChar(200) },
];
export async function trackedSubs(tx) {
  return new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('SubRecipes')} WHERE StockTracked=1`)).recordset.map((r) => r.Id));
}

async function existingIngredients(tx) {
  return new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('Ingredients')}`)).recordset.map((r) => r.Id));
}

// ------------------------------------------------------------- stok durumu
export async function stockSummary() {
  const pool = await getPool();
  const r = await br(pool.request()).query(`
    SELECT IngredientId, SUM(Qty) AS Qty, MAX(MoveDate) AS LastMove,
           SUM(CASE WHEN MoveType='sale' THEN -Qty ELSE 0 END) AS SoldQty,
           SUM(CASE WHEN MoveType='purchase' THEN Qty ELSE 0 END) AS PurchasedQty
    FROM ${T('StockMovements')} WHERE BranchId=@br GROUP BY IngredientId`);
  return r.recordset.map((x) => ({
    ingredientId: x.IngredientId, qty: num(x.Qty), lastMove: isoDate(x.LastMove), soldQty: num(x.SoldQty), purchasedQty: num(x.PurchasedQty),
  }));
}

export async function listMovements({ ingredientId, from, to, type, limit = 500 } = {}) {
  const pool = await getPool();
  const rq = br(pool.request());
  const where = ['m.BranchId=@br'];
  if (ingredientId) { rq.input('ing', ID, ingredientId); where.push('m.IngredientId=@ing'); }
  if (from) { rq.input('from', sql.Date, toDate(from)); where.push('m.MoveDate>=@from'); }
  if (to) { rq.input('to', sql.Date, toDate(to)); where.push('m.MoveDate<=@to'); }
  if (type) {
    if (!MOVE_TYPES.includes(type)) throw httpError(400, 'Geçersiz hareket türü');
    rq.input('type', sql.NVarChar(12), type); where.push('m.MoveType=@type');
  }
  rq.input('lim', sql.Int, Math.min(Math.max(Number(limit) || 500, 1), 5000));
  const r = await rq.query(`
    SELECT m.*, o.Note AS OrderNote
    FROM ${T('StockMovements')} m LEFT JOIN ${T('SalesOrders')} o ON o.Id = m.OrderId
    WHERE ${where.join(' AND ')}
    ORDER BY m.MoveDate DESC, m.CreatedAt DESC LIMIT @lim`);
  return r.recordset.map((m) => ({
    id: m.Id, date: isoDate(m.MoveDate), type: m.MoveType, ingredientId: m.IngredientId, qty: num(m.Qty),
    unitPrice: num(m.UnitPrice), orderId: m.OrderId ?? null, note: m.Note ?? m.OrderNote ?? '', invoiceId: m.InvoiceId ?? null,
    supplierId: m.SupplierId ?? null, invoiceNo: m.InvoiceNo ?? null, invoiceDate: m.InvoiceDate ? isoDate(m.InvoiceDate) : null,
    productId: m.ProductId ?? null, productQty: num(m.ProductQty), batchId: m.BatchId ?? null,
  }));
}

/**
 * Mal girişi / fire / düzeltme. Giriş pozitif, fire negatif olmalı.
 * Mal girişinde supplierId, invoiceNo, invoiceDate; ürün bazlı firede productId, productQty ve batchId (aynı kaydın hareketleri) gelebilir.
 */
export function addMovements(list) {
  if (!Array.isArray(list) || !list.length) throw httpError(400, 'Hareket listesi boş');
  return withTx(async (tx) => {
    const ings = await existingIngredients(tx);
    const sups = new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('Suppliers')}`)).recordset.map((r) => r.Id));
    const rows = list.map((m) => {
      if (m.type === 'purchase' && m.supplierId && !sups.has(m.supplierId)) throw httpError(400, 'Tedarikçi bulunamadı');
      if (m.invoiceDate && m.invoiceDate > m.date) throw httpError(400, 'Fatura tarihi giriş tarihinden sonra olamaz');
      if (!['purchase', 'waste', 'adjust'].includes(m.type)) throw httpError(400, `Bu türde hareket elle eklenemez: ${m.type}`);
      if (!ings.has(m.ingredientId)) throw httpError(400, `Hammadde bulunamadı: ${m.ingredientId}`);
      const q = Number(m.qty);
      if (!Number.isFinite(q) || q === 0) throw httpError(400, 'Miktar sıfır olamaz');
      if (m.type === 'purchase' && q < 0) throw httpError(400, 'Giriş miktarı pozitif olmalı');
      if (m.type === 'waste' && q > 0) throw httpError(400, 'Fire miktarı negatif olmalı');
      return fullRow(randomUUID(), m, q);
    });
    await insertMany(tx, 'StockMovements', FULL_COLS, rows);
    return rows.length;
  });
}

/** Sayım: sayılan miktar ile sistemdeki stok farkı kadar 'count' hareketi oluşturur. */
export function stockCount({ date, note, counts }) {
  if (!Array.isArray(counts) || !counts.length) throw httpError(400, 'Sayım listesi boş');
  const d = toDate(date);
  return withTx(async (tx) => {
    const ings = await existingIngredients(tx);
    const cur = new Map((await br(new sql.Request(tx)).query(`SELECT IngredientId, SUM(Qty) AS Q FROM ${T('StockMovements')} WHERE BranchId=@br GROUP BY IngredientId`))
      .recordset.map((r) => [r.IngredientId, Number(r.Q)]));
    const rows = [];
    for (const c of counts) {
      if (!ings.has(c.ingredientId)) continue;
      const counted = Number(c.counted);
      if (!Number.isFinite(counted) || counted < 0) throw httpError(400, 'Sayılan miktar geçersiz');
      const diff = Math.round((counted - (cur.get(c.ingredientId) ?? 0)) * 1e6) / 1e6;
      // fark 0 olsa da kaydedilir: varyans raporu hangi hammaddenin hangi gün sayıldığını buradan bilir
      rows.push([randomUUID(), d, 'count', c.ingredientId, diff, null, null, str(note || 'Sayım', 500)]);
    }
    await insertMany(tx, 'StockMovements', MOVE_COLS, rows);
    return rows.length;
  });
}

/** Hareketi siler. Ürün bazlı firede aynı kayda ait tüm hammadde hareketleri birlikte silinir. */
export async function deleteMovement(id) {
  const pool = await getPool();
  const r = await br(pool.request()).input('id', ID, id).query(`SELECT MoveType, OrderId, BatchId FROM ${T('StockMovements')} WHERE Id=@id AND BranchId=@br`);
  if (!r.recordset.length) throw httpError(404, 'Hareket bulunamadı');
  if (r.recordset[0].OrderId) throw httpError(400, 'Satış hareketleri satış girişi silinerek geri alınır');
  if (r.recordset[0].MoveType === 'transfer') throw httpError(400, 'Transfer hareketleri Transfer listesinden geri alınır');
  const batch = r.recordset[0].BatchId;
  // aynı kaydın (ürün firesi, üretim) tüm hareketleri; transfer karşı şubeyi de içerdiği için burada silinmez
  const deleted = await withTx(async (tx) => {
    const d = await new sql.Request(tx).input('id', ID, id).input('b', ID, batch)
      .query(`DELETE FROM ${T('StockMovements')} WHERE Id=@id OR (@b IS NOT NULL AND BatchId=@b AND OrderId IS NULL AND MoveType<>'transfer')`);
    if (batch) await new sql.Request(tx).input('b', ID, batch).query(`DELETE FROM ${T('SubStockMovements')} WHERE BatchId=@b AND OrderId IS NULL`);
    return d.rowsAffected[0];
  });
  return { deleted };
}

// ------------------------------------------------------------- şubeler arası transfer
/**
 * Bu şubeden başka bir şubeye hammadde transferi: kaynakta −, hedefte + 'transfer' hareketi (aynı BatchId).
 * items: [{ ingredientId, qty }] (temel birimde, pozitif)
 */
export function transferStock({ date, toBranch, note, items } = {}) {
  toDate(date);
  const from = branchId();
  if (!toBranch || toBranch === from) throw httpError(400, 'Hedef şube seçin (bulunduğunuz şubeden farklı)');
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Transfer listesi boş');
  return withTx(async (tx) => {
    const target = (await new sql.Request(tx).input('b', ID, toBranch).query(`SELECT Name, Active FROM ${T('Branches')} WHERE Id=@b`)).recordset[0];
    if (!target || !target.Active) throw httpError(400, 'Hedef şube bulunamadı');
    const source = (await new sql.Request(tx).input('b', ID, from).query(`SELECT Name FROM ${T('Branches')} WHERE Id=@b`)).recordset[0];
    const ings = await existingIngredients(tx);
    const batch = randomUUID();
    const out = [], inn = [];
    for (const it of items) {
      const q = Number(it.qty);
      if (!ings.has(it.ingredientId)) throw httpError(400, `Hammadde bulunamadı: ${it.ingredientId}`);
      if (!Number.isFinite(q) || q <= 0) throw httpError(400, 'Transfer miktarı pozitif olmalı');
      const n = str(note, 400);
      out.push({ date, type: 'transfer', ingredientId: it.ingredientId, unitPrice: null, note: `→ ${target.Name}${n ? ` · ${n}` : ''}`, batchId: batch, q: -q });
      inn.push({ date, type: 'transfer', ingredientId: it.ingredientId, unitPrice: null, note: `← ${source?.Name ?? from}${n ? ` · ${n}` : ''}`, batchId: batch, q });
    }
    await insertMany(tx, 'StockMovements', FULL_COLS, out.map((m) => fullRow(randomUUID(), m, m.q)));
    await runInBranch(toBranch, () => insertMany(tx, 'StockMovements', FULL_COLS, inn.map((m) => fullRow(randomUUID(), m, m.q))));
    return { batchId: batch, items: items.length, to: target.Name };
  });
}

/** Bu şubenin gönderdiği / aldığı transferler (her kayıt bir parti) */
export async function listTransfers({ limit = 100 } = {}) {
  const pool = await getPool();
  const r = await br(pool.request()).input('lim', sql.Int, Math.min(Math.max(Number(limit) || 100, 1), 1000)).query(`
    SELECT m.BatchId, MIN(m.MoveDate) AS MoveDate, MIN(m.CreatedAt) AS CreatedAt, COUNT(*) AS Items,
      MAX(CASE WHEN m.Qty < 0 THEN 1 ELSE 0 END) AS Outgoing,
      (SELECT x.BranchId FROM ${T('StockMovements')} x WHERE x.BatchId = m.BatchId AND x.BranchId <> @br LIMIT 1) AS Other,
      MAX(m.Note) AS Note
    FROM ${T('StockMovements')} m WHERE m.MoveType='transfer' AND m.BranchId=@br
    GROUP BY m.BatchId ORDER BY MIN(m.CreatedAt) DESC LIMIT @lim`);
  return r.recordset.map((x) => ({ batchId: x.BatchId, date: isoDate(x.MoveDate), items: x.Items, outgoing: !!x.Outgoing, otherBranch: x.Other ?? null, note: x.Note ?? '' }));
}

/** Transferi iki şubeden birden geri alır (yalnızca gönderen şube) */
export async function deleteTransfer(batchId) {
  const pool = await getPool();
  const r = await br(pool.request()).input('b', ID, batchId)
    .query(`SELECT COUNT(*) AS n FROM ${T('StockMovements')} WHERE BatchId=@b AND MoveType='transfer' AND BranchId=@br AND Qty<0`);
  if (!r.recordset[0].n) throw httpError(404, 'Transfer bulunamadı veya bu şube göndermemiş');
  const d = await pool.request().input('b', ID, batchId).query(`DELETE FROM ${T('StockMovements')} WHERE BatchId=@b AND MoveType='transfer'`);
  return { deleted: d.rowsAffected[0] };
}

// ------------------------------------------------------------- varyans
/** Sayım yapılan günler (son 60) ve o gün sayılan hammadde sayısı */
export async function countDates() {
  const pool = await getPool();
  const r = await br(pool.request()).query(`
    SELECT MoveDate, COUNT(DISTINCT IngredientId) AS Items
    FROM ${T('StockMovements')} WHERE MoveType='count' AND BranchId=@br GROUP BY MoveDate ORDER BY MoveDate DESC LIMIT 60`);
  return r.recordset.map((x) => ({ date: isoDate(x.MoveDate), items: x.Items }));
}

/**
 * Dönem varyansı: açılış = `from` günü sonundaki stok, kapanış = `to` günü sonundaki stok.
 * Gerçek tüketim = açılış + giriş + düzeltme − kapanış; teorik = satışlardan ve ara reçete üretiminden reçeteyle düşülen; fire = kayıtlı fire.
 * Açıklanamayan kayıp = gerçek − teorik − fire = dönemdeki sayım farklarının eksisi.
 */
export async function variance({ from, to } = {}) {
  const f = toDate(from), t = toDate(to);
  if (f >= t) throw httpError(400, 'Kapanış tarihi açılıştan sonra olmalı');
  const pool = await getPool();
  const r = await br(pool.request()).input('f', sql.Date, f).input('t', sql.Date, t).query(`
    SELECT IngredientId,
      SUM(CASE WHEN MoveDate<=@f THEN Qty ELSE 0 END) AS Opening,
      SUM(CASE WHEN MoveDate<=@t THEN Qty ELSE 0 END) AS Closing,
      SUM(CASE WHEN MoveDate>@f AND MoveDate<=@t AND MoveType='purchase' THEN Qty ELSE 0 END) AS Purchased,
      SUM(CASE WHEN MoveDate>@f AND MoveDate<=@t AND MoveType IN ('adjust','transfer') THEN Qty ELSE 0 END) AS Adjusted,
      -SUM(CASE WHEN MoveDate>@f AND MoveDate<=@t AND MoveType IN ('sale','prep') THEN Qty ELSE 0 END) AS Sold,
      -SUM(CASE WHEN MoveDate>@f AND MoveDate<=@t AND MoveType='waste' THEN Qty ELSE 0 END) AS Wasted,
      -SUM(CASE WHEN MoveDate>@f AND MoveDate<=@t AND MoveType='count' THEN Qty ELSE 0 END) AS Unexplained,
      SUM(CASE WHEN MoveDate>@f AND MoveDate<=@t AND MoveType='count' THEN 1 ELSE 0 END) AS CountRows,
      SUM(CASE WHEN MoveDate<=@f AND MoveType='count' THEN 1 ELSE 0 END) AS CountedBefore,
      MAX(CASE WHEN MoveDate>@f AND MoveDate<=@t AND MoveType='count' THEN MoveDate END) AS LastCount
    FROM ${T('StockMovements')} WHERE MoveDate<=@t AND BranchId=@br GROUP BY IngredientId`);
  return r.recordset.map((x) => ({
    ingredientId: x.IngredientId, opening: num(x.Opening), closing: num(x.Closing), purchased: num(x.Purchased), adjusted: num(x.Adjusted),
    sold: num(x.Sold), wasted: num(x.Wasted), unexplained: num(x.Unexplained),
    counted: x.CountRows > 0, countedBefore: x.CountedBefore > 0, lastCount: x.LastCount ? isoDate(x.LastCount) : null,
  }));
}

// --------------------------------------------------------- satış girişleri
export async function listOrders({ from, to, limit = 200 } = {}) {
  const pool = await getPool();
  const rq = br(pool.request());
  const where = ['BranchId=@br'];
  if (from) { rq.input('from', sql.Date, toDate(from)); where.push('OrderDate>=@from'); }
  if (to) { rq.input('to', sql.Date, toDate(to)); where.push('OrderDate<=@to'); }
  rq.input('lim', sql.Int, Math.min(Math.max(Number(limit) || 200, 1), 2000));
  const orders = (await rq.query(`SELECT * FROM ${T('SalesOrders')} WHERE ${where.join(' AND ')} ORDER BY OrderDate DESC, CreatedAt DESC LIMIT @lim`)).recordset;
  if (!orders.length) return [];
  const ids = orders.map((o) => o.Id);
  const items = await inList(pool, `SELECT * FROM ${T('SalesOrderItems')} WHERE OrderId IN (%IDS%) ORDER BY OrderId, SortOrder`, ids);
  const moves = await inList(pool, `SELECT OrderId, IngredientId, Qty FROM ${T('StockMovements')} WHERE OrderId IN (%IDS%)`, ids);
  const subMoves = await inList(pool, `SELECT OrderId, SubRecipeId, Qty FROM ${T('SubStockMovements')} WHERE OrderId IN (%IDS%)`, ids);
  return orders.map((o) => ({
    id: o.Id, date: isoDate(o.OrderDate), note: o.Note ?? '', createdAt: o.CreatedAt?.toISOString?.() ?? '',
    source: o.Source ?? 'manual', sourceRef: o.SourceRef ?? '',
    items: items.filter((i) => i.OrderId === o.Id).map((i) => ({
      productId: i.ProductId, productName: i.ProductName, qty: num(i.Qty), unitCost: num(i.UnitCost), unitPrice: num(i.UnitPrice),
      ...(i.ListPrice !== null && i.ListPrice !== undefined ? { listPrice: num(i.ListPrice) } : {}),
      ...(i.Discount ? { discount: num(i.Discount) } : {}),
      ...(i.CompQty ? { compQty: num(i.CompQty) } : {}),
    })),
    consumption: moves.filter((m) => m.OrderId === o.Id).map((m) => ({ ingredientId: m.IngredientId, qty: -num(m.Qty) })),
    subConsumption: subMoves.filter((m) => m.OrderId === o.Id).map((m) => ({ subRecipeId: m.SubRecipeId, qty: -num(m.Qty) })),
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
  validateOrder(o);
  return withTx(async (tx) => createOrderTx(tx, o, await existingIngredients(tx)));
}

function validateOrder(o) {
  if (!o || !Array.isArray(o.items) || !o.items.length) throw httpError(400, 'Satış girişinde ürün yok');
  toDate(o.date);
  for (const it of o.items) {
    const q = Number(it.qty);
    if (!Number.isFinite(q) || q <= 0) throw httpError(400, 'Ürün adedi pozitif olmalı');
  }
}

async function createOrderTx(tx, o, ings) {
  const id = typeof o.id === 'string' && o.id && o.id.length <= 64 ? o.id : randomUUID();
  const d = toDate(o.date);
  const source = SOURCES.includes(o.source) ? o.source : 'manual';
  await br(new sql.Request(tx)).input('id', ID, id).input('d', sql.Date, d).input('n', sql.NVarChar(500), str(o.note, 500))
    .input('s', sql.NVarChar(20), source).input('r', sql.NVarChar(200), str(o.sourceRef, 200))
    .query(`INSERT INTO ${T('SalesOrders')} (Id, OrderDate, Note, Source, SourceRef, BranchId) VALUES (@id, @d, @n, @s, @r, @br)`);
  await insertMany(tx, 'SalesOrderItems', ITEM_COLS, o.items.map((it, k) => itemRow(id, it, k)));
  const rows = (o.consumption ?? [])
    .filter((c) => ings.has(c.ingredientId) && Number(c.qty) > 0)
    .map((c, k) => [`${id}_${k}`.slice(0, 64), d, 'sale', c.ingredientId, -Number(c.qty), null, id, null]);
  await insertMany(tx, 'StockMovements', MOVE_COLS, rows);
  // stokta takip edilen ara reçeteler ara reçete stoğundan düşer
  const subs = await trackedSubs(tx);
  const subRows = (o.subConsumption ?? [])
    .filter((c) => subs.has(c.subRecipeId) && Number(c.qty) > 0)
    .map((c, k) => [`${id}_s${k}`.slice(0, 64), d, 'sale', c.subRecipeId, -Number(c.qty), id, null, null, null]);
  await insertMany(tx, 'SubStockMovements', SUB_COLS, subRows);
  return { id, movements: rows.length + subRows.length };
}

// ------------------------------------------------------------- POS aktarımı
/** Verilen günlerde daha önce POS'tan aktarılmış satış girişleri */
export async function posOrdersOn(dates) {
  const list = [...new Set((dates ?? []).filter((d) => DATE_RE.test(d)))].slice(0, 400);
  if (!list.length) return [];
  const pool = await getPool();
  const rq = br(pool.request());
  list.forEach((d, k) => rq.input(`d${k}`, sql.Date, toDate(d)));
  const r = await rq.query(`
    SELECT o.Id, o.OrderDate, o.SourceRef, o.CreatedAt, COUNT(i.RowId) AS Items, SUM(i.Qty) AS Qty
    FROM ${T('SalesOrders')} o LEFT JOIN ${T('SalesOrderItems')} i ON i.OrderId = o.Id
    WHERE o.Source = 'pos' AND o.BranchId=@br AND o.OrderDate IN (${list.map((_, k) => `@d${k}`).join(',')})
    GROUP BY o.Id, o.OrderDate, o.SourceRef, o.CreatedAt ORDER BY o.OrderDate`);
  return r.recordset.map((x) => ({
    id: x.Id, date: isoDate(x.OrderDate), sourceRef: x.SourceRef ?? '', createdAt: x.CreatedAt?.toISOString?.() ?? '', items: x.Items, qty: num(x.Qty),
  }));
}

/**
 * POS aktarımı: tek transaction'da (isteğe bağlı) aynı günün eski POS girişlerini siler,
 * yeni girişleri oluşturur ve ürün eşleştirmelerini kaydeder.
 */
export function importPos({ orders = [], replaceIds = [], mappings = [] } = {}, userName) {
  if (!Array.isArray(orders) || !orders.length) throw httpError(400, 'Aktarılacak satış yok');
  if (orders.length > 400) throw httpError(400, 'Tek seferde en çok 400 gün aktarılabilir');
  orders.forEach(validateOrder);
  return withTx(async (tx) => {
    let removed = 0;
    for (const id of replaceIds.slice(0, 400)) {
      const r = await br(new sql.Request(tx)).input('id', ID, String(id))
        .query(`DELETE FROM ${T('SalesOrders')} WHERE Id=@id AND Source='pos' AND BranchId=@br`);
      removed += r.rowsAffected[0];
    }
    const ings = await existingIngredients(tx);
    const created = [];
    for (const o of orders) created.push(await createOrderTx(tx, { ...o, id: undefined, source: 'pos' }, ings));
    await saveMappingsTx(tx, mappings, userName);
    return { created, removed };
  });
}

async function saveMappingsTx(tx, mappings, userName) {
  for (const m of (mappings ?? []).slice(0, 5000)) {
    const key = str(m.posKey, 200);
    if (!key) continue;
    await new sql.Request(tx).input('k', sql.NVarChar(200), key).input('n', sql.NVarChar(200), str(m.posName, 200) ?? key)
      .input('p', ID, m.ignored ? null : str(m.productId, 64)).input('i', sql.Bit, !!m.ignored).input('u', sql.NVarChar(200), str(userName, 200))
      .query(`
        INSERT INTO ${T('PosMappings')} (PosKey, PosName, ProductId, Ignored, UpdatedBy) VALUES (@k, @n, @p, @i, @u)
        ON DUPLICATE KEY UPDATE PosName=VALUES(PosName), ProductId=VALUES(ProductId), Ignored=VALUES(Ignored), UpdatedAt=UTC_TIMESTAMP(), UpdatedBy=VALUES(UpdatedBy)`);
  }
}

export function savePosMappings(mappings, userName) {
  return withTx((tx) => saveMappingsTx(tx, mappings, userName));
}

export async function deletePosMapping(key) {
  const pool = await getPool();
  await pool.request().input('k', sql.NVarChar(200), String(key)).query(`DELETE FROM ${T('PosMappings')} WHERE PosKey=@k`);
}

export async function posConfig() {
  const pool = await getPool();
  const m = (await pool.request().query(`SELECT * FROM ${T('PosMappings')} ORDER BY PosName`)).recordset;
  const t = (await pool.request().query(`SELECT * FROM ${T('PosTemplates')} ORDER BY Name`)).recordset;
  return {
    mappings: m.map((x) => ({
      posKey: x.PosKey, posName: x.PosName, productId: x.ProductId ?? null, ignored: !!x.Ignored,
      updatedAt: x.UpdatedAt?.toISOString?.() ?? '', updatedBy: x.UpdatedBy ?? '',
    })),
    templates: t.map((x) => {
      let config = {};
      try { config = JSON.parse(x.Config); } catch { /* bozuk şablon yok sayılır */ }
      return { id: x.Id, name: x.Name, config, updatedAt: x.UpdatedAt?.toISOString?.() ?? '' };
    }),
  };
}

export async function savePosTemplate(id, { name, config }) {
  if (!str(name, 200)) throw httpError(400, 'Şablon adı gerekli');
  const json = JSON.stringify(config ?? {});
  if (json.length > 20000) throw httpError(400, 'Şablon çok büyük');
  const pool = await getPool();
  await pool.request().input('id', ID, String(id).slice(0, 64)).input('n', sql.NVarChar(200), str(name, 200)).input('c', sql.NVarChar(sql.MAX), json)
    .query(`
      INSERT INTO ${T('PosTemplates')} (Id, Name, Config) VALUES (@id, @n, @c)
      ON DUPLICATE KEY UPDATE Name=VALUES(Name), Config=VALUES(Config), UpdatedAt=UTC_TIMESTAMP()`);
}

export async function deletePosTemplate(id) {
  const pool = await getPool();
  await pool.request().input('id', ID, String(id)).query(`DELETE FROM ${T('PosTemplates')} WHERE Id=@id`);
}

export async function deleteOrder(id) {
  const pool = await getPool();
  const r = await br(pool.request()).input('id', ID, id).query(`DELETE FROM ${T('SalesOrders')} WHERE Id=@id AND BranchId=@br`);
  if (!r.rowsAffected[0]) throw httpError(404, 'Satış girişi bulunamadı');
}

// ------------------------------------------------------- yedek / geri yükleme
export async function exportStock() {
  const pool = await getPool();
  // tüm şubeler
  const branches = (await pool.request().query(`SELECT DISTINCT BranchId FROM ${T('SalesOrders')}`)).recordset.map((r) => r.BranchId);
  const orders = [];
  for (const b of branches) orders.push(...(await runInBranch(b, () => listOrders({ limit: 2000000 })).catch(() => [])).map((o) => ({ ...o, branchId: b })));
  const moves = (await pool.request().query(`SELECT * FROM ${T('StockMovements')} WHERE OrderId IS NULL ORDER BY MoveDate, CreatedAt`)).recordset;
  const subMoves = (await pool.request().query(`SELECT * FROM ${T('SubStockMovements')} WHERE OrderId IS NULL ORDER BY MoveDate, CreatedAt`)).recordset;
  return {
    salesOrders: orders,
    subStockMovements: subMoves.map((m) => ({
      id: m.Id, date: isoDate(m.MoveDate), type: m.MoveType, subRecipeId: m.SubRecipeId, qty: num(m.Qty), batchId: m.BatchId ?? null, note: m.Note ?? '', createdBy: m.CreatedBy ?? '', branchId: m.BranchId,
    })),
    stockMovements: moves.map((m) => ({
      id: m.Id, date: isoDate(m.MoveDate), type: m.MoveType, ingredientId: m.IngredientId, qty: num(m.Qty), unitPrice: num(m.UnitPrice), note: m.Note ?? '', branchId: m.BranchId,
      supplierId: m.SupplierId ?? null, invoiceNo: m.InvoiceNo ?? null, invoiceDate: m.InvoiceDate ? isoDate(m.InvoiceDate) : null,
      productId: m.ProductId ?? null, productQty: num(m.ProductQty), batchId: m.BatchId ?? null,
    })),
  };
}

/** replaceAll içinde, aynı transaction'da çağrılır */
export async function importStock(tx, { salesOrders = [], stockMovements = [], subStockMovements = [] } = {}) {
  const ings = await existingIngredients(tx);
  const subIds = new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('SubRecipes')}`)).recordset.map((r) => r.Id));
  // her kayıt kendi şubesine yazılır (eski yedeklerde şube yoksa ana şube)
  const byBranch = (list) => list.reduce((m, x) => m.set(x.branchId || MAIN, [...(m.get(x.branchId || MAIN) ?? []), x]), new Map());
  for (const o of salesOrders) {
    await runInBranch(o.branchId || MAIN, async () => {
      await br(new sql.Request(tx)).input('id', ID, o.id).input('d', sql.Date, toDate(o.date)).input('n', sql.NVarChar(500), str(o.note, 500))
        .input('s', sql.NVarChar(20), SOURCES.includes(o.source) ? o.source : 'manual').input('r', sql.NVarChar(200), str(o.sourceRef, 200))
        .query(`INSERT INTO ${T('SalesOrders')} (Id, OrderDate, Note, Source, SourceRef, BranchId) VALUES (@id, @d, @n, @s, @r, @br)`);
      await insertMany(tx, 'SalesOrderItems', ITEM_COLS, (o.items ?? []).map((it, k) => itemRow(o.id, it, k)));
      await insertMany(tx, 'StockMovements', MOVE_COLS, (o.consumption ?? []).filter((c) => ings.has(c.ingredientId))
        .map((c, k) => [`${o.id}_${k}`.slice(0, 64), toDate(o.date), 'sale', c.ingredientId, -num(c.qty), null, o.id, null]));
      await insertMany(tx, 'SubStockMovements', SUB_COLS, (o.subConsumption ?? []).filter((c) => subIds.has(c.subRecipeId))
        .map((c, k) => [`${o.id}_s${k}`.slice(0, 64), toDate(o.date), 'sale', c.subRecipeId, -num(c.qty), o.id, null, null, null]));
    });
  }
  for (const [b, list] of byBranch(subStockMovements.filter((m) => subIds.has(m.subRecipeId) && m.type !== 'sale'))) {
    await runInBranch(b, () => insertMany(tx, 'SubStockMovements', SUB_COLS,
      list.map((m) => [m.id || randomUUID(), toDate(m.date), str(m.type, 12), m.subRecipeId, num(m.qty), null, str(m.batchId, 64), str(m.note, 500), str(m.createdBy, 200)])));
  }
  // tedarikçiler bu noktada geri yüklenmiş olur; artık olmayan tedarikçi bağı boşaltılır
  const sups = new Set((await new sql.Request(tx).query(`SELECT Id FROM ${T('Suppliers')}`)).recordset.map((r) => r.Id));
  for (const [b, list] of byBranch(stockMovements.filter((m) => ings.has(m.ingredientId) && MOVE_TYPES.includes(m.type) && m.type !== 'sale'))) {
    await runInBranch(b, () => insertMany(tx, 'StockMovements', FULL_COLS,
      list.map((m) => fullRow(m.id || randomUUID(), { ...m, supplierId: sups.has(m.supplierId) ? m.supplierId : null }, num(m.qty)))));
  }
}
