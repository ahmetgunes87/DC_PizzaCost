import { randomUUID } from 'node:crypto';
import { T, getPool, sql } from './db.js';
import { httpError } from './repo.js';
import { branchId } from './branch.js';

/** Sayım şablonları: depodaki raf/bölge sırasına göre hammadde listeleri (şube bazında) */
const ID = sql.NVarChar(64);
const br = (rq) => rq.input('br', sql.NVarChar(64), branchId());

export async function listTemplates() {
  const pool = await getPool();
  const r = await br(pool.request()).query(`SELECT * FROM ${T('CountTemplates')} WHERE BranchId=@br ORDER BY SortOrder, Name`);
  return r.recordset.map((x) => ({ id: x.Id, name: x.Name, items: JSON.parse(x.Items), sortOrder: x.SortOrder, updatedBy: x.UpdatedBy ?? '', updatedAt: x.UpdatedAt?.toISOString?.() ?? null }));
}

/** items: [{ ingredientId, section? }] — section: raf/bölge başlığı */
export async function saveTemplate(id, { name, items, sortOrder } = {}, userName) {
  const n = String(name ?? '').trim().slice(0, 200);
  if (!n) throw httpError(400, 'Şablon adı gerekli');
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Şablonda en az bir hammadde olmalı');
  const clean = items.slice(0, 2000).filter((x) => x && typeof x.ingredientId === 'string')
    .map((x) => ({ ingredientId: x.ingredientId.slice(0, 64), ...(x.section ? { section: String(x.section).slice(0, 100) } : {}) }));
  const pool = await getPool();
  const tid = id || randomUUID();
  const rq = () => br(pool.request()).input('id', ID, tid).input('n', sql.NVarChar(200), n).input('i', sql.NVarChar(sql.MAX), JSON.stringify(clean))
    .input('s', sql.Int, Number.isInteger(sortOrder) ? sortOrder : 0).input('by', sql.NVarChar(200), userName ?? null);
  const up = await rq().query(`UPDATE ${T('CountTemplates')} SET Name=@n, Items=@i, SortOrder=@s, UpdatedBy=@by, UpdatedAt=UTC_TIMESTAMP() WHERE Id=@id AND BranchId=@br`);
  if (!up.rowsAffected[0]) {
    // aynı kimlikte başka şubenin şablonu varsa üzerine yazılmaz
    if ((await rq().query(`SELECT 1 AS x FROM ${T('CountTemplates')} WHERE Id=@id`)).recordset.length) throw httpError(404, 'Şablon bulunamadı');
    await rq().query(`INSERT INTO ${T('CountTemplates')} (Id, BranchId, Name, Items, SortOrder, UpdatedBy) VALUES (@id, @br, @n, @i, @s, @by)`);
  }
  return (await listTemplates()).find((t) => t.id === tid);
}

export async function deleteTemplate(id) {
  const pool = await getPool();
  const r = await br(pool.request()).input('id', ID, id).query(`DELETE FROM ${T('CountTemplates')} WHERE Id=@id AND BranchId=@br`);
  if (!r.rowsAffected[0]) throw httpError(404, 'Şablon bulunamadı');
}
