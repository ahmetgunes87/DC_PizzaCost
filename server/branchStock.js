/**
 * Şubeye özel stok ayarları: minimum (kritik) stok seviyesi her şube için ayrı tutulur.
 * Eski sürümde hammadde kaydındaki tek "min. stok" tüm şubeler için geçerliydi; ilk açılışta
 * mevcut tüm şubelere kopyalanır (bkz. schema.js migrate).
 */
import { T, getPool, sql } from './db.js';
import { httpError } from './repo.js';
import { branchId } from './branch.js';

const ID = sql.NVarChar(64);
const DEC = sql.Decimal(19, 6);

/** Şubenin minimum stokları: { ingredientId: miktar (temel birimde) } */
export async function minStocks(branch = branchId()) {
  const pool = await getPool();
  const r = await pool.request().input('b', ID, branch).query(`SELECT IngredientId, MinStock FROM ${T('BranchStock')} WHERE BranchId=@b`);
  return Object.fromEntries(r.recordset.map((x) => [x.IngredientId, Number(x.MinStock)]));
}

/** Hammaddelere şubenin minimum stoğunu uygular (sunucu içi hesaplar: alarm, asistan) */
export async function withBranchMins(ingredients, branch = branchId()) {
  const m = await minStocks(branch);
  return ingredients.map((i) => ({ ...i, minStock: m[i.id] ?? null }));
}

/** Tek hammaddenin bu şubedeki minimum stoğunu yazar; null/0 → kaldırır */
export async function setMinStock(ingredientId, value, branch = branchId()) {
  if (typeof ingredientId !== 'string' || !ingredientId) throw httpError(400, 'Hammadde gerekli');
  const v = value === null || value === undefined || value === '' ? null : Number(value);
  if (v !== null && (!Number.isFinite(v) || v < 0)) throw httpError(400, 'Geçersiz minimum stok');
  const pool = await getPool();
  const exists = (await pool.request().input('i', ID, ingredientId).query(`SELECT 1 AS x FROM ${T('Ingredients')} WHERE Id=@i`)).recordset.length;
  if (!exists) throw httpError(404, 'Hammadde bulunamadı');
  const rq = pool.request().input('b', ID, branch).input('i', ID, ingredientId);
  if (!v) await rq.query(`DELETE FROM ${T('BranchStock')} WHERE BranchId=@b AND IngredientId=@i`);
  else await rq.input('v', DEC, v).query(`
    UPDATE ${T('BranchStock')} SET MinStock=@v WHERE BranchId=@b AND IngredientId=@i;
    IF @@ROWCOUNT = 0 INSERT INTO ${T('BranchStock')} (BranchId, IngredientId, MinStock) VALUES (@b, @i, @v);`);
  return minStocks(branch);
}
