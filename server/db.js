import 'dotenv/config';
import mysql from 'mysql2/promise';
import { BRANCH_TABLES, branchId } from './branch.js';

/**
 * MySQL bağlantı katmanı.
 *
 * Uygulama kodu sorguları tek tip biçimde yazar: `@ad` parametreleri, `[Sütun]` adları, `N'metin'`.
 * Bu katman onları MySQL'e çevirir (`?`, `Sütun`, 'metin') ve sonucu { recordset, recordsets, rowsAffected, insertId }
 * olarak döndürür. Böylece sorgu yazımı ve parametre türleri (sql.NVarChar, sql.Date …) tek yerde ele alınır.
 */

const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|evet)$/i.test(v));

export const SCHEMA = process.env.DB_SCHEMA || 'cost';
if (!/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(SCHEMA)) throw new Error(`Geçersiz DB_SCHEMA: ${SCHEMA}`);

/** Önekli tablo adı: T('Products') -> `cost_Products` (MySQL'de şema = veritabanı olduğundan önek kullanılır) */
export const T = (name) => `\`${SCHEMA}_${name}\``;
/** Önekli tablo adı, tırnaksız (information_schema sorguları için) */
export const tableName = (name) => `${SCHEMA}_${name}`;

// ------------------------------------------------------------------ parametre türleri
// Sorgulardaki tür bilgisi değerin MySQL'e uygun biçime çevrilmesi için kullanılır.
const mkType = (name) => {
  const f = (...args) => ({ type: name, args });
  f.type = name;
  return f;
};
const typeName = (t) => (t && typeof t === 'object' ? t.type : t?.type) ?? null;

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function convert(type, v) {
  if (v === undefined || v === null) return null;
  switch (type) {
    case 'Bit': return v ? 1 : 0;
    case 'Date':
      if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : ymd(v);
      return typeof v === 'string' ? v.slice(0, 10) : v;
    case 'DateTime': case 'DateTime2': case 'SmallDateTime': case 'DateTimeOffset':
      if (typeof v === 'string' || typeof v === 'number') { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; }
      return v;
    default:
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v;
  }
}

// ------------------------------------------------------------------ sorgu çevirisi
const IDENT = /^[A-Za-z_][A-Za-z0-9_ ]*$/;

/** `@ad` → ?, [ad] → `ad`, N'..' → '..'; tırnak ve yorum içine dokunmaz. */
export function translate(text, params) {
  let out = '';
  const values = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    // tek tırnaklı metin ('' kaçışı dahil)
    if (c === "'") {
      let j = i + 1;
      while (j < n) { if (text[j] === "'") { if (text[j + 1] === "'") { j += 2; continue; } break; } j++; }
      // MySQL ters bölüyü kaçış sayar; metin içinde ters bölü varsa iki katına çıkar
      out += text.slice(i, j + 1).replace(/\\/g, '\\\\');
      i = j + 1;
      continue;
    }
    // satır yorumu
    if (c === '-' && text[i + 1] === '-') {
      const j = text.indexOf('\n', i);
      out += '-- ' + text.slice(i + 2, j < 0 ? n : j).trimStart();
      i = j < 0 ? n : j;
      continue;
    }
    if (c === '`') { const j = text.indexOf('`', i + 1); out += text.slice(i, j + 1); i = j + 1; continue; }
    if (c === '[') {
      const j = text.indexOf(']', i + 1);
      const name = j > 0 ? text.slice(i + 1, j) : '';
      if (IDENT.test(name)) { out += `\`${name}\``; i = j + 1; continue; }
    }
    if ((c === 'N' || c === 'n') && text[i + 1] === "'" && !/[A-Za-z0-9_]/.test(text[i - 1] ?? ' ')) { i += 1; continue; }
    if (c === '@') {
      if (text[i + 1] === '@') throw new Error(`MySQL'e çevrilmemiş ifade: ${text.slice(i, i + 12)}`);
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i + 1));
      if (m) {
        if (!(m[0] in params)) throw new Error(`Sorgu parametresi tanımlı değil: @${m[0]}`);
        values.push(params[m[0]]);
        out += '?';
        i += 1 + m[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return {
    sql: out.replace(/\bSYSUTCDATETIME\(\)/gi, 'UTC_TIMESTAMP()').replace(/\bISNULL\(/gi, 'IFNULL('),
    values,
  };
}

const isHeader = (x) => x && !Array.isArray(x) && typeof x === 'object' && 'affectedRows' in x;

function shape(res) {
  const multi = Array.isArray(res) && res.length > 0 && (Array.isArray(res[0]) || isHeader(res[0]));
  const parts = multi ? res : [res];
  const recordsets = parts.filter(Array.isArray);
  const headers = parts.filter(isHeader);
  return {
    recordset: recordsets[0],
    recordsets,
    rowsAffected: parts.map((p) => (Array.isArray(p) ? p.length : p.affectedRows ?? 0)),
    insertId: headers.length ? headers[headers.length - 1].insertId : undefined,
  };
}

// ------------------------------------------------------------------ bağlantı
function config() {
  const host = process.env.DB_SERVER || process.env.DB_HOST;
  const database = process.env.DB_DATABASE || process.env.DB_NAME;
  const missing = [!host && 'DB_SERVER', !database && 'DB_DATABASE'].filter(Boolean);
  if (missing.length) throw new Error(`.env dosyasında eksik ayar: ${missing.join(', ')} (bkz. .env.example)`);
  // "SUNUCU,PORT" veya "SUNUCU:PORT" biçimi de desteklenir; MYSQL_PORT önceliklidir
  // panelden kopyalanan "http://sunucu/" biçimi de kabul edilir
  const [h, portInHost] = host.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '').split(/[,:]/).map((x) => x.trim());
  const portStr = process.env.MYSQL_PORT || portInHost || process.env.DB_PORT;
  return {
    host: h,
    port: portStr ? Number(portStr) : 3306,
    database,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    charset: 'utf8mb4_unicode_ci',
    timezone: 'Z',
    decimalNumbers: true,
    supportBigNumbers: true,
    multipleStatements: true,
    connectTimeout: 15000,
    connectionLimit: Number(process.env.DB_POOL_MAX || 10),
    waitForConnections: true,
    enableKeepAlive: true,
    ...(bool(process.env.DB_ENCRYPT, false) ? { ssl: { rejectUnauthorized: !bool(process.env.DB_TRUST_SERVER_CERTIFICATE, true) } } : {}),
    // evet/hayır (TINYINT(1)) alanlar true/false olarak döner
    typeCast: (field, next) => {
      if (field.type === 'TINY' && field.length === 1) { const v = field.string(); return v === null ? null : v === '1'; }
      return next();
    },
  };
}

/** Günlük için bağlantı hedefi (şifresiz): sunucu:port/veritabanı */
export function dbTarget() {
  try { const c = config(); return `${c.host}:${c.port}/${c.database}`; } catch (e) { return e.message; }
}

class Request {
  constructor(target) { this.target = target; this.params = {}; }
  input(name, type, value) {
    if (arguments.length === 2) { value = type; type = null; }
    this.params[name] = convert(typeName(type), value);
    return this;
  }
  async query(text) {
    const { sql: q, values } = translate(text, this.params);
    const runner = this.target instanceof Transaction ? this.target.conn : this.target.raw;
    if (!runner) throw new Error('Transaction başlatılmadı');
    const [res] = await runner.query({ sql: q, values });
    return shape(res);
  }
}

class Pool {
  constructor(raw) { this.raw = raw; }
  request() { return new Request(this); }
  close() { return this.raw.end(); }
}

class Transaction {
  constructor(pool) { this.pool = pool; this.conn = null; }
  async begin() {
    this.conn = await this.pool.raw.getConnection();
    await this.conn.beginTransaction();
  }
  async commit() { try { await this.conn.commit(); } finally { this.conn.release(); this.conn = null; } }
  async rollback() { if (!this.conn) return; try { await this.conn.rollback(); } finally { this.conn.release(); this.conn = null; } }
}

function createPool() {
  const raw = mysql.createPool(config());
  // her bağlantı UTC ve READ COMMITTED ile çalışır (tarihler ve kilitler tutarlı olsun)
  raw.pool.on('connection', (c) => {
    c.query("SET time_zone = '+00:00'; SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
  });
  return raw;
}

let poolPromise = null;
export function getPool() {
  if (!poolPromise) {
    poolPromise = (async () => {
      const raw = createPool();
      try { await raw.query('SELECT 1'); } catch (e) { await raw.end().catch(() => {}); throw e; }
      return new Pool(raw);
    })().catch((e) => { poolPromise = null; throw e; });
  }
  return poolPromise;
}

export async function closePool() {
  if (poolPromise) {
    const p = await poolPromise.catch(() => null);
    poolPromise = null;
    if (p) await p.close();
  }
}

/** Bir transaction içinde iş çalıştırır; hata olursa geri alır. */
export async function withTx(fn) {
  const pool = await getPool();
  const tx = new Transaction(pool);
  await tx.begin();
  try {
    const r = await fn(tx);
    await tx.commit();
    return r;
  } catch (e) {
    try { await tx.rollback(); } catch { /* zaten geri alınmış */ }
    throw e;
  }
}

/** Tür adları (sql.NVarChar(200), sql.Date …) ve sınıflar: sorgu kodu bunlarla yazılır */
const TYPES = ['NVarChar', 'VarChar', 'Char', 'NChar', 'Int', 'BigInt', 'SmallInt', 'TinyInt', 'Decimal', 'Numeric', 'Float', 'Real', 'Bit',
  'Date', 'DateTime', 'DateTime2', 'SmallDateTime', 'DateTimeOffset', 'VarBinary', 'Binary', 'Text', 'NText', 'UniqueIdentifier'];
export const sql = { MAX: -1, Request, Transaction, ...Object.fromEntries(TYPES.map((t) => [t, mkType(t)])) };

/**
 * Çok satırlı parametreli INSERT; büyük listeleri parçalara böler.
 * columns: [{ name, type }]  rows: [[v1, v2, ...]]
 */
export async function insertMany(tx, table, columnsIn, rowsIn) {
  if (!rowsIn.length) return;
  // şubeye ait tablolarda şube sütunu verilmemişse isteğin şubesi yazılır
  let columns = columnsIn, rows = rowsIn;
  if (BRANCH_TABLES.has(table) && !columnsIn.some((c) => c.name === 'BranchId')) {
    const b = branchId();
    columns = [...columnsIn, { name: 'BranchId', type: sql.NVarChar(64) }];
    rows = rowsIn.map((r) => [...r, b]);
  }
  const perRow = columns.length;
  const chunk = Math.max(1, Math.floor(2000 / perRow));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const req = new sql.Request(tx);
    const values = part.map((row, r) => {
      const ps = row.map((v, c) => {
        const p = `p${r}_${c}`;
        req.input(p, columns[c].type, v === undefined ? null : v);
        return `@${p}`;
      });
      return `(${ps.join(',')})`;
    });
    await req.query(`INSERT INTO ${T(table)} (${columns.map((c) => `[${c.name}]`).join(',')}) VALUES ${values.join(',')}`);
  }
}
