import { T, getPool, sql } from './db.js';
import { httpError } from './repo.js';
import { branchId } from './branch.js';

/**
 * Bütçe ve hedefler (şube + ay bazında): ciro hedefi, food cost % hedefi, satın alma bütçesi.
 * İlerleme: ay içi gerçekleşen + takvim gününe göre ay sonu tahmini.
 */
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const num = (v) => (v === null || v === undefined ? null : Number(v));
const pos = (v) => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) || n < 0 ? null : n; };
const br = (rq) => rq.input('br', sql.NVarChar(64), branchId());

/** Yerel tarih (sunucu Türkiye saatinde çalışır) */
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function listBudgets({ year } = {}) {
  const y = /^\d{4}$/.test(String(year ?? '')) ? String(year) : localToday().slice(0, 4);
  const pool = await getPool();
  const r = await br(pool.request()).input('y', sql.NVarChar(5), `${y}-`)
    .query(`SELECT * FROM ${T('Budgets')} WHERE BranchId=@br AND LEFT(Month, 5)=@y ORDER BY Month`);
  return r.recordset.map((x) => ({ month: x.Month, revenue: num(x.Revenue), foodCostPct: num(x.FoodCostPct), purchases: num(x.Purchases) }));
}

export async function saveBudget({ month, revenue, foodCostPct, purchases } = {}) {
  if (!MONTH_RE.test(month ?? '')) throw httpError(400, 'Ay YYYY-AA biçiminde olmalı');
  const fc = pos(foodCostPct);
  if (fc !== null && fc > 100) throw httpError(400, 'Food cost hedefi %0–100 arasında olmalı');
  const pool = await getPool();
  await br(pool.request()).input('m', sql.Char(7), month).input('r', sql.Decimal(19, 2), pos(revenue)).input('f', sql.Decimal(9, 2), fc).input('p', sql.Decimal(19, 2), pos(purchases))
    .query(`
      UPDATE ${T('Budgets')} SET Revenue=@r, FoodCostPct=@f, Purchases=@p, UpdatedAt=SYSUTCDATETIME() WHERE BranchId=@br AND Month=@m;
      IF @@ROWCOUNT = 0 INSERT INTO ${T('Budgets')} (BranchId, Month, Revenue, FoodCostPct, Purchases) VALUES (@br, @m, @r, @f, @p);`);
  return { month, revenue: pos(revenue), foodCostPct: fc, purchases: pos(purchases) };
}

/**
 * Ayın ilerlemesi. Alış tutarı = mal girişi miktarı / paket miktarı × paket fiyatı (KDV hariç).
 * products: ürün bazında ciro ve maliyet (kategori food cost'u istemcide menü kategorisine göre toplanır).
 */
export async function budgetProgress({ month } = {}) {
  const m = MONTH_RE.test(month ?? '') ? month : localToday().slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const from = new Date(Date.UTC(y, mo - 1, 1)), to = new Date(Date.UTC(y, mo - 1, daysInMonth));
  const today = localToday();
  const elapsed = today < `${m}-01` ? 0 : today.slice(0, 7) > m ? daysInMonth : Number(today.slice(8, 10));
  const pool = await getPool();
  const rq = () => br(pool.request()).input('f', sql.Date, from).input('t', sql.Date, to);
  const sales = (await rq().query(`
    SELECT i.ProductId, MAX(i.ProductName) AS Name, SUM(i.Qty) AS Qty, SUM(i.Qty * ISNULL(i.UnitPrice, 0)) AS Revenue, SUM(i.Qty * ISNULL(i.UnitCost, 0)) AS Cost
    FROM ${T('SalesOrders')} o JOIN ${T('SalesOrderItems')} i ON i.OrderId = o.Id
    WHERE o.BranchId=@br AND o.OrderDate BETWEEN @f AND @t GROUP BY i.ProductId`)).recordset;
  const days = (await rq().query(`SELECT COUNT(DISTINCT OrderDate) AS n FROM ${T('SalesOrders')} WHERE BranchId=@br AND OrderDate BETWEEN @f AND @t`)).recordset[0].n;
  const buy = (await rq().query(`
    SELECT SUM(m.Qty / NULLIF(i.PackageSize, 0) * ISNULL(m.UnitPrice, 0)) AS Amount
    FROM ${T('StockMovements')} m JOIN ${T('Ingredients')} i ON i.Id = m.IngredientId
    WHERE m.BranchId=@br AND m.MoveType='purchase' AND m.MoveDate BETWEEN @f AND @t`)).recordset[0].Amount;
  const budget = (await br(pool.request()).input('m', sql.Char(7), m).query(`SELECT * FROM ${T('Budgets')} WHERE BranchId=@br AND Month=@m`)).recordset[0];
  const revenue = sales.reduce((a, x) => a + Number(x.Revenue), 0);
  const cost = sales.reduce((a, x) => a + Number(x.Cost), 0);
  const purchases = num(buy) ?? 0;
  const scale = elapsed ? daysInMonth / elapsed : null;
  return {
    month: m, daysInMonth, elapsed, salesDays: days,
    target: budget ? { revenue: num(budget.Revenue), foodCostPct: num(budget.FoodCostPct), purchases: num(budget.Purchases) } : null,
    actual: { revenue, cost, foodCostPct: revenue > 0 ? (cost / revenue) * 100 : null, purchases },
    forecast: scale ? { revenue: revenue * scale, purchases: purchases * scale, foodCostPct: revenue > 0 ? (cost / revenue) * 100 : null } : null,
    products: sales.map((x) => ({ productId: x.ProductId, name: x.Name, qty: num(x.Qty), revenue: num(x.Revenue), cost: num(x.Cost) })),
  };
}
