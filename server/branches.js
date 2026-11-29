import { randomUUID } from 'node:crypto';
import { T, getPool, sql } from './db.js';
import { httpError } from './repo.js';
import { MAIN, runInBranch } from './branch.js';
import { effectiveRole } from './perms.js';

/** Şube tanımları, istek şubesinin çözülmesi ve merkez karşılaştırması */
const ID = sql.NVarChar(64);
const num = (v) => (v === null || v === undefined ? null : Number(v));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toDate = (s) => {
  if (!DATE_RE.test(s ?? '')) throw httpError(400, `Geçersiz tarih: ${s}`);
  return new Date(`${s}T00:00:00Z`);
};

let cache = null;
async function load() {
  const pool = await getPool();
  const r = await pool.request().query(`SELECT * FROM ${T('Branches')} ORDER BY SortOrder, Name`);
  cache = r.recordset.map((b) => ({ id: b.Id, name: b.Name, menuId: b.MenuId ?? null, address: b.Address ?? '', active: !!b.Active, sortOrder: b.SortOrder }));
  return cache;
}
export const listBranches = () => load();

/**
 * İstek şubesi: X-Branch başlığı (yoksa kullanıcının ilk şubesi, o da yoksa ana şube).
 * Kullanıcının şube listesi varsa yalnızca onlara erişebilir; yöneticiler hepsine.
 */
export function branchMiddleware() {
  return async (req, _res, next) => {
    try {
      const list = cache ?? (await load());
      const allowed = req.user?.branches ?? null;
      const want = typeof req.headers['x-branch'] === 'string' ? req.headers['x-branch'] : '';
      const active = list.filter((b) => b.active);
      let b = want || (allowed ? allowed.find((x) => active.some((a) => a.id === x)) : null) || MAIN;
      if (!list.some((x) => x.id === b)) b = MAIN; // silinmiş/yanlış şube: ana şubeye düş
      if (allowed && !allowed.includes(b)) return next(httpError(403, 'Bu şubeye erişim yetkiniz yok'));
      req.branch = b;
      // yetki kontrolleri bu şubedeki role göre yapılır (varsayılan rol req.user.baseRole'da kalır)
      if (req.user) req.user = { ...req.user, baseRole: req.user.role, role: effectiveRole(req.user, b) };
      runInBranch(b, () => next());
    } catch (e) { next(e); }
  };
}

export async function saveBranch(id, { name, menuId, address, active, sortOrder } = {}) {
  const n = String(name ?? '').trim().slice(0, 200);
  if (!n) throw httpError(400, 'Şube adı gerekli');
  if (id === MAIN && active === false) throw httpError(400, 'Ana şube pasif yapılamaz');
  const pool = await getPool();
  const bid = id || randomUUID();
  await pool.request().input('id', ID, bid).input('n', sql.NVarChar(200), n).input('m', ID, menuId || null)
    .input('a', sql.NVarChar(500), address ? String(address).slice(0, 500) : null).input('ac', sql.Bit, active !== false)
    .input('s', sql.Int, Number.isInteger(sortOrder) ? sortOrder : 0)
    .query(`
      INSERT INTO ${T('Branches')} (Id, Name, MenuId, Address, Active, SortOrder) VALUES (@id, @n, @m, @a, @ac, @s)
      ON DUPLICATE KEY UPDATE Name=VALUES(Name), MenuId=VALUES(MenuId), Address=VALUES(Address), Active=VALUES(Active), SortOrder=VALUES(SortOrder)`);
  await load();
  return cache.find((b) => b.id === bid);
}

/** Yalnızca hiç kaydı olmayan şube silinebilir; kaydı olan pasif yapılır */
export async function deleteBranch(id) {
  if (id === MAIN) throw httpError(400, 'Ana şube silinemez');
  const pool = await getPool();
  const r = await pool.request().input('id', ID, id).query(`
    SELECT (SELECT COUNT(*) FROM ${T('StockMovements')} WHERE BranchId=@id) + (SELECT COUNT(*) FROM ${T('SalesOrders')} WHERE BranchId=@id)
         + (SELECT COUNT(*) FROM ${T('PurchaseOrders')} WHERE BranchId=@id) + (SELECT COUNT(*) FROM ${T('Invoices')} WHERE BranchId=@id) AS n`);
  if (r.recordset[0].n) throw httpError(400, 'Bu şubenin kayıtları var; silmek yerine pasif yapın');
  await pool.request().input('id', ID, id).query(`DELETE FROM ${T('Branches')} WHERE Id=@id`);
  await load();
}

/**
 * Merkez paneli: dönemdeki ciro, satış maliyeti; hammadde bazında fire, açıklanamayan kayıp, alış ve transfer miktarları.
 * Değerleme (₺) istemcide güncel birim maliyetle yapılır.
 */
export async function compareBranches({ from, to } = {}) {
  const f = toDate(from), t = toDate(to);
  if (f > t) throw httpError(400, 'Başlangıç bitişten sonra olamaz');
  const pool = await getPool();
  const sales = (await pool.request().input('f', sql.Date, f).input('t', sql.Date, t).query(`
    SELECT o.BranchId, COUNT(DISTINCT o.Id) AS Orders, COUNT(DISTINCT o.OrderDate) AS Days,
      SUM(i.Qty * ISNULL(i.UnitPrice, 0)) AS Revenue, SUM(i.Qty * ISNULL(i.UnitCost, 0)) AS Cost, SUM(i.Qty) AS Qty
    FROM ${T('SalesOrders')} o JOIN ${T('SalesOrderItems')} i ON i.OrderId = o.Id
    WHERE o.OrderDate BETWEEN @f AND @t GROUP BY o.BranchId`)).recordset;
  const moves = (await pool.request().input('f', sql.Date, f).input('t', sql.Date, t).query(`
    SELECT BranchId, IngredientId,
      -SUM(CASE WHEN MoveType='waste' THEN Qty ELSE 0 END) AS Waste,
      -SUM(CASE WHEN MoveType='count' THEN Qty ELSE 0 END) AS Loss,
      SUM(CASE WHEN MoveType='purchase' THEN Qty ELSE 0 END) AS Purchased,
      SUM(CASE WHEN MoveType='purchase' THEN Qty * ISNULL(UnitPrice, 0) ELSE 0 END) AS PurchaseUnits,
      SUM(CASE WHEN MoveType='transfer' THEN Qty ELSE 0 END) AS Transfer
    FROM ${T('StockMovements')} WHERE MoveDate BETWEEN @f AND @t AND MoveType IN ('waste','count','purchase','transfer')
    GROUP BY BranchId, IngredientId`)).recordset;
  const counted = (await pool.request().input('f', sql.Date, f).input('t', sql.Date, t).query(`
    SELECT BranchId, COUNT(DISTINCT MoveDate) AS Counts FROM ${T('StockMovements')} WHERE MoveType='count' AND MoveDate BETWEEN @f AND @t GROUP BY BranchId`)).recordset;
  const branches = await load();
  return branches.map((b) => {
    const s = sales.find((x) => x.BranchId === b.id);
    return {
      branchId: b.id, name: b.name, active: b.active,
      orders: s?.Orders ?? 0, days: s?.Days ?? 0, revenue: num(s?.Revenue) ?? 0, cost: num(s?.Cost) ?? 0, qty: num(s?.Qty) ?? 0,
      counts: counted.find((x) => x.BranchId === b.id)?.Counts ?? 0,
      ingredients: moves.filter((m) => m.BranchId === b.id).map((m) => ({
        ingredientId: m.IngredientId, waste: num(m.Waste), loss: num(m.Loss), purchased: num(m.Purchased), purchaseUnits: num(m.PurchaseUnits), transfer: num(m.Transfer),
      })),
    };
  });
}
