import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { T, getPool, sql } from './db.js';
import { httpError } from './repo.js';
import { can, isRole } from './perms.js';

const scrypt = promisify(scryptCb);
const ID = sql.NVarChar(64);
const here = path.dirname(fileURLToPath(import.meta.url));
export const SETUP_CODE_FILE = path.join(here, '..', 'logs', 'ilk-kurulum-kodu.txt');

export const COOKIE = 'cost_sid';
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 7);
export const MIN_PASSWORD = 8;

// ------------------------------------------------------------------- parola
/** scrypt ile parola özeti: "scrypt$N$r$p$salt$hash" (base64) */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const N = 16384, r = 8, p = 1;
  const key = await scrypt(password, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${Buffer.from(key).toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const key = Buffer.from(await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) }));
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export function checkPasswordPolicy(pw) {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) throw httpError(400, `Şifre en az ${MIN_PASSWORD} karakter olmalı`);
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(pw) || !/\d/.test(pw)) throw httpError(400, 'Şifre en az bir harf ve bir rakam içermeli');
}

// ------------------------------------------------------------------- çerez
export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const isSecure = (req) => req.secure || req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-visitor']?.includes('https');

function setSessionCookie(req, res, token, maxAgeSec) {
  const attrs = [`${COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (isSecure(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

const sha = (s) => createHash('sha256').update(s).digest('hex');

// ------------------------------------------------------------------- kullanıcılar
const toUser = (r) => r && ({
  id: r.Id, username: r.Username, displayName: r.DisplayName, role: r.Role, active: !!r.Active,
  mustChangePassword: !!r.MustChangePassword, createdAt: r.CreatedAt?.toISOString?.() ?? null, lastLoginAt: r.LastLoginAt?.toISOString?.() ?? null,
  // erişebildiği şubeler; null = tümü (yöneticiler her zaman tümü)
  branches: r.Role === 'admin' ? null : parseBranches(r.Branches),
  // şubeye özel roller { şubeId: rolId }; yöneticide yok
  branchRoles: r.Role === 'admin' ? {} : parseBranchRoles(r.BranchRoles),
});
function parseBranchRoles(v) {
  if (!v) return {};
  try {
    const o = JSON.parse(v);
    return o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).filter(([k, x]) => typeof k === 'string' && typeof x === 'string')) : {};
  } catch { return {}; }
}
/** Şubeye özel rol eşlemesini doğrular: geçerli rol, yönetici olamaz (yönetici her şubede geçerli tek roldür) */
function cleanBranchRoles(v) {
  if (v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw httpError(400, 'Geçersiz şube rolleri');
  const out = {};
  for (const [b, r] of Object.entries(v).slice(0, 100)) {
    if (r === null || r === '') continue;
    if (!isRole(r)) throw httpError(400, 'Geçersiz rol');
    if (r === 'admin') throw httpError(400, 'Yönetici rolü şubeye özel verilemez; varsayılan rol olarak verin');
    out[String(b).slice(0, 64)] = r;
  }
  return out;
}
function parseBranches(v) {
  if (!v) return null;
  try { const a = JSON.parse(v); return Array.isArray(a) && a.length ? a.map(String) : null; } catch { return null; }
}

export async function userCount() {
  const pool = await getPool();
  return (await pool.request().query(`SELECT COUNT(*) AS n FROM ${T('Users')}`)).recordset[0].n;
}

export async function listUsers() {
  const pool = await getPool();
  return (await pool.request().query(`SELECT * FROM ${T('Users')} ORDER BY Active DESC, DisplayName`)).recordset.map(toUser);
}

async function getUserRow(where, params) {
  const pool = await getPool();
  const rq = pool.request();
  for (const [k, [t, v]] of Object.entries(params)) rq.input(k, t, v);
  return (await rq.query(`SELECT * FROM ${T('Users')} WHERE ${where}`)).recordset[0];
}

const normUsername = (u) => String(u ?? '').trim().toLocaleLowerCase('tr');

export async function createUser({ username, displayName, role, password, mustChangePassword = true }) {
  const uname = normUsername(username);
  if (!/^[a-z0-9._@-]{3,100}$/.test(uname)) throw httpError(400, 'Kullanıcı adı 3–100 karakter; harf, rakam ve . _ - @ içerebilir (Türkçe karakter olmadan)');
  if (!isRole(role)) throw httpError(400, 'Geçersiz rol');
  checkPasswordPolicy(password);
  if (await getUserRow('Username=@u', { u: [sql.NVarChar(100), uname] })) throw httpError(409, 'Bu kullanıcı adı zaten var');
  const id = randomUUID();
  const pool = await getPool();
  await pool.request()
    .input('id', ID, id).input('u', sql.NVarChar(100), uname).input('d', sql.NVarChar(200), String(displayName || uname).slice(0, 200))
    .input('r', sql.NVarChar(20), role).input('h', sql.NVarChar(300), await hashPassword(password)).input('m', sql.Bit, !!mustChangePassword)
    .query(`INSERT INTO ${T('Users')} (Id, Username, DisplayName, Role, PasswordHash, MustChangePassword) VALUES (@id, @u, @d, @r, @h, @m)`);
  return toUser(await getUserRow('Id=@id', { id: [ID, id] }));
}

export async function updateUser(id, { displayName, role, active, branches, branchRoles }) {
  const before = await getUserRow('Id=@id', { id: [ID, id] });
  if (!before) throw httpError(404, 'Kullanıcı bulunamadı');
  if (role !== undefined && !isRole(role)) throw httpError(400, 'Geçersiz rol');
  // son aktif yöneticiyi kilitlemeye izin verme
  const demotes = (role !== undefined && role !== 'admin') || active === false;
  if (before.Role === 'admin' && before.Active && demotes) {
    const pool = await getPool();
    const n = (await pool.request().query(`SELECT COUNT(*) AS n FROM ${T('Users')} WHERE Role='admin' AND Active=1`)).recordset[0].n;
    if (n <= 1) throw httpError(400, 'Son aktif yönetici pasif yapılamaz veya rolü değiştirilemez');
  }
  const pool = await getPool();
  await pool.request().input('id', ID, id)
    .input('d', sql.NVarChar(200), displayName !== undefined ? String(displayName).slice(0, 200) : before.DisplayName)
    .input('r', sql.NVarChar(20), role ?? before.Role).input('a', sql.Bit, active ?? !!before.Active)
    .input('b', sql.NVarChar(sql.MAX), branches === undefined ? before.Branches ?? null : Array.isArray(branches) && branches.length ? JSON.stringify(branches.map(String).slice(0, 100)) : null)
    .input('br', sql.NVarChar(sql.MAX), branchRoles === undefined ? before.BranchRoles ?? null : JSON.stringify(cleanBranchRoles(branchRoles)))
    .query(`UPDATE ${T('Users')} SET DisplayName=@d, Role=@r, Active=@a, Branches=@b, BranchRoles=@br WHERE Id=@id`);
  if (active === false || (role !== undefined && role !== before.Role)) await revokeSessions(id);
  return { before: toUser(before), after: toUser(await getUserRow('Id=@id', { id: [ID, id] })) };
}

export async function setPassword(id, password, { mustChange }) {
  checkPasswordPolicy(password);
  const pool = await getPool();
  const r = await pool.request().input('id', ID, id).input('h', sql.NVarChar(300), await hashPassword(password)).input('m', sql.Bit, !!mustChange)
    .query(`UPDATE ${T('Users')} SET PasswordHash=@h, MustChangePassword=@m WHERE Id=@id; SELECT @@ROWCOUNT AS n`);
  if (!r.recordset[0].n) throw httpError(404, 'Kullanıcı bulunamadı');
}

// ------------------------------------------------------------------- arayüz tercihleri
const UI_MAX = 20000;
export async function getUiPrefs(id) {
  const row = await getUserRow('Id=@id', { id: [ID, id] });
  try { const v = row?.UiPrefs ? JSON.parse(row.UiPrefs) : {}; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
/** Kullanıcının kendi arayüz tercihleri; içerik arayüzde doğrulanır, burada yalnızca biçim ve boyut kontrolü yapılır */
export async function setUiPrefs(id, prefs) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw httpError(400, 'Geçersiz tercih');
  const json = JSON.stringify(prefs);
  if (json.length > UI_MAX) throw httpError(400, 'Tercih verisi çok büyük');
  const pool = await getPool();
  await pool.request().input('id', ID, id).input('p', sql.NVarChar(sql.MAX), json).query(`UPDATE ${T('Users')} SET UiPrefs=@p WHERE Id=@id`);
  return prefs;
}

// ------------------------------------------------------------------- oturum
export async function createSession(req, res, userId) {
  const token = randomBytes(32).toString('base64url');
  const pool = await getPool();
  await pool.request().input('id', sql.NVarChar(128), sha(token)).input('u', ID, userId)
    .input('e', sql.DateTime2, new Date(Date.now() + SESSION_DAYS * 86400000))
    .input('ua', sql.NVarChar(300), String(req.headers['user-agent'] ?? '').slice(0, 300))
    .query(`INSERT INTO ${T('Sessions')} (Id, UserId, ExpiresAt, UserAgent) VALUES (@id, @u, @e, @ua);
            UPDATE ${T('Users')} SET LastLoginAt=SYSUTCDATETIME() WHERE Id=@u;
            DELETE FROM ${T('Sessions')} WHERE ExpiresAt < SYSUTCDATETIME();`);
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
}

export async function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const pool = await getPool();
    await pool.request().input('id', sql.NVarChar(128), sha(token)).query(`DELETE FROM ${T('Sessions')} WHERE Id=@id`);
  }
  setSessionCookie(req, res, '', 0);
}

export async function revokeSessions(userId, exceptReq) {
  const pool = await getPool();
  const keep = exceptReq ? sha(parseCookies(exceptReq.headers.cookie)[COOKIE] ?? '') : '';
  await pool.request().input('u', ID, userId).input('k', sql.NVarChar(128), keep).query(`DELETE FROM ${T('Sessions')} WHERE UserId=@u AND Id<>@k`);
}

/** Çerezdeki oturumu doğrular; geçerliyse req.user atanır. Süre her gün kayar şekilde uzar. */
export async function loadSession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const pool = await getPool();
  const r = (await pool.request().input('id', sql.NVarChar(128), sha(token)).query(`
    SELECT s.ExpiresAt, s.LastSeenAt, u.* FROM ${T('Sessions')} s JOIN ${T('Users')} u ON u.Id = s.UserId
    WHERE s.Id=@id AND s.ExpiresAt > SYSUTCDATETIME()`)).recordset[0];
  if (!r || !r.Active) return null;
  if (Date.now() - new Date(r.LastSeenAt).getTime() > 86400000) {
    await pool.request().input('id', sql.NVarChar(128), sha(token)).input('e', sql.DateTime2, new Date(Date.now() + SESSION_DAYS * 86400000))
      .query(`UPDATE ${T('Sessions')} SET LastSeenAt=SYSUTCDATETIME(), ExpiresAt=@e WHERE Id=@id`);
    setSessionCookie(req, res, token, SESSION_DAYS * 86400);
  }
  return toUser(r);
}

// ------------------------------------------------------------------- giriş denemesi sınırı
const failures = new Map(); // anahtar: kullanıcıadı|ip → { n, until }
const LOCK_AFTER = 5, LOCK_MS = 60000;
export function checkRateLimit(key) {
  const f = failures.get(key);
  if (f && f.until > Date.now()) throw httpError(429, `Çok fazla hatalı deneme. ${Math.ceil((f.until - Date.now()) / 1000)} saniye sonra tekrar deneyin.`);
}
export function recordFailure(key) {
  const f = failures.get(key) ?? { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= LOCK_AFTER) { f.until = Date.now() + LOCK_MS; f.n = 0; }
  failures.set(key, f);
}
export const clearFailures = (key) => failures.delete(key);

export async function authenticate(username, password) {
  const row = await getUserRow('Username=@u', { u: [sql.NVarChar(100), normUsername(username)] });
  // kullanıcı yoksa da aynı sürede yanıt ver (kullanıcı adı tahminini zorlaştırır)
  const ok = await verifyPassword(String(password ?? ''), row?.PasswordHash ?? 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(88));
  if (!row || !ok) return null;
  if (!row.Active) throw httpError(403, 'Bu kullanıcı pasif. Yöneticinize başvurun.');
  return toUser(row);
}

export async function verifyUserPassword(id, password) {
  const row = await getUserRow('Id=@id', { id: [ID, id] });
  return !!row && verifyPassword(String(password ?? ''), row.PasswordHash);
}

// ------------------------------------------------------------------- ilk kurulum kodu
let setupCode = null;
/** Hiç kullanıcı yoksa tek kullanımlık kurulum kodu üretir ve logs/ilk-kurulum-kodu.txt dosyasına yazar */
export async function prepareSetup() {
  if ((await userCount()) > 0) { setupCode = null; if (existsSync(SETUP_CODE_FILE)) rmSync(SETUP_CODE_FILE); return null; }
  setupCode = randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8).toUpperCase();
  mkdirSync(path.dirname(SETUP_CODE_FILE), { recursive: true });
  writeFileSync(SETUP_CODE_FILE, `Maliyet Yönetimi — ilk kurulum kodu\n\n${setupCode}\n\nUygulamayı açın, "İlk kurulum" ekranında bu kodu girerek yönetici hesabını oluşturun.\nKod tek kullanımlıktır; hesap oluşunca bu dosya silinir.\n`, 'utf-8');
  return setupCode;
}
export function checkSetupCode(code) {
  if (!setupCode) throw httpError(400, 'Kurulum zaten tamamlanmış');
  const a = Buffer.from(String(code ?? '').trim().toUpperCase()), b = Buffer.from(setupCode);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw httpError(403, 'Kurulum kodu hatalı');
}
export function finishSetup() { setupCode = null; if (existsSync(SETUP_CODE_FILE)) rmSync(SETUP_CODE_FILE); }
export const setupRequired = () => !!setupCode;

// ------------------------------------------------------------------- ara katmanlar
export const requirePerm = (perm) => (req, _res, next) => (can(req.user, perm) ? next() : next(httpError(403, 'Bu işlem için yetkiniz yok')));
