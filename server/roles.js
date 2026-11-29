/**
 * Rol tanımlarının saklanması. Roles tablosunda yalnızca değiştirilmiş varsayılan roller ve
 * yöneticinin eklediği roller durur; kayıt silinirse varsayılan rol kodda tanımlı haline döner.
 */
import { randomBytes } from 'node:crypto';
import { T, getPool, sql } from './db.js';
import { httpError } from './repo.js';
import { ADMIN, DEFAULT_ROLES, cleanPerms, getRole, listRoles, setRoles } from './perms.js';

const RID = sql.NVarChar(20);
let loading = null;

export async function loadRoles() {
  const pool = await getPool();
  const rows = (await pool.request().query(`SELECT Id, Label, Description, PermsJson FROM ${T('Roles')} ORDER BY SortOrder, Label`)).recordset;
  setRoles(rows.map((r) => {
    let perms = [];
    try { perms = JSON.parse(r.PermsJson); } catch { /* bozuk kayıt → yetkisiz */ }
    return { id: r.Id, label: r.Label, description: r.Description ?? '', perms };
  }));
  return listRoles();
}

/** İlk istekte rolleri bir kez yükler (veritabanı yoksa varsayılanlarla devam eder) */
export function ensureRoles() {
  loading ??= loadRoles().catch((e) => { loading = null; throw e; });
  return loading;
}

async function usersWithRole(id) {
  const pool = await getPool();
  return (await pool.request().input('r', RID, id).query(`SELECT COUNT(*) AS n FROM ${T('Users')} WHERE Role=@r`)).recordset[0].n;
}

/** Rol oluşturur (id yoksa) veya günceller. Dönen: { before, after } */
export async function saveRole(id, body = {}) {
  if (id === ADMIN) throw httpError(400, 'Yönetici rolü her zaman tüm yetkilere sahiptir; değiştirilemez');
  const before = id ? getRole(id) : null;
  if (id && !before) throw httpError(404, 'Rol bulunamadı');
  const label = String(body.label ?? before?.label ?? '').trim().slice(0, 100);
  if (!label) throw httpError(400, 'Rol adı boş olamaz');
  if (listRoles().some((r) => r.id !== id && r.label.toLocaleLowerCase('tr') === label.toLocaleLowerCase('tr'))) throw httpError(409, 'Bu adla bir rol zaten var');
  const description = String(body.description ?? before?.description ?? '').trim().slice(0, 400);
  const perms = cleanPerms(body.perms ?? before?.perms ?? []);
  const rid = id ?? `r_${randomBytes(6).toString('hex')}`;
  const pool = await getPool();
  await pool.request().input('id', RID, rid).input('l', sql.NVarChar(100), label).input('d', sql.NVarChar(400), description || null)
    .input('p', sql.NVarChar(sql.MAX), JSON.stringify(perms))
    .query(`INSERT INTO ${T('Roles')} (Id, Label, Description, PermsJson) VALUES (@id, @l, @d, @p)
            ON DUPLICATE KEY UPDATE Label=VALUES(Label), Description=VALUES(Description), PermsJson=VALUES(PermsJson)`);
  await loadRoles();
  return { before: before ? { id, ...before } : null, after: { id: rid, ...getRole(rid) } };
}

/** Eklenen rolü siler; varsayılan rolü kodda tanımlı haline döndürür */
export async function deleteRole(id) {
  if (id === ADMIN) throw httpError(400, 'Yönetici rolü silinemez');
  const before = getRole(id);
  if (!before) throw httpError(404, 'Rol bulunamadı');
  const builtin = Object.prototype.hasOwnProperty.call(DEFAULT_ROLES, id);
  if (!builtin) {
    const n = await usersWithRole(id);
    if (n) throw httpError(409, `Bu rolde ${n} kullanıcı var; önce kullanıcılara başka rol verin`);
  }
  const pool = await getPool();
  await pool.request().input('id', RID, id).query(`DELETE FROM ${T('Roles')} WHERE Id=@id`);
  await loadRoles();
  return { before: { id, ...before }, after: builtin ? { id, ...getRole(id) } : null, reset: builtin };
}
