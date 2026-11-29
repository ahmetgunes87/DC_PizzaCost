import 'dotenv/config';
import sql from 'mssql';
import { BRANCH_TABLES, branchId } from './branch.js';

const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|evet)$/i.test(v));

export const SCHEMA = process.env.DB_SCHEMA || 'cost';
if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(SCHEMA)) throw new Error(`Geçersiz DB_SCHEMA: ${SCHEMA}`);

/** Şema önekli tablo adı: T('Products') -> [cost].[Products] */
export const T = (name) => `[${SCHEMA}].[${name}]`;

function config() {
  const required = ['DB_SERVER', 'DB_DATABASE'];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`.env dosyasında eksik ayar: ${missing.join(', ')} (bkz. .env.example)`);

  // "SUNUCU\INSTANCE" ve "SUNUCU,PORT" biçimlerini destekle
  const [hostPart, portInServer] = process.env.DB_SERVER.split(',').map((x) => x.trim());
  const [server, instanceName] = hostPart.split('\\');
  // Bazı barındırmalar DB_PORT'u kendi (ör. MySQL 3306) değeriyle ezer: MSSQL_PORT veya "SUNUCU,PORT" önceliklidir
  const portStr = process.env.MSSQL_PORT || portInServer || process.env.DB_PORT;
  const cfg = {
    server,
    database: process.env.DB_DATABASE,
    port: portStr ? Number(portStr) : instanceName ? undefined : 1433,
    pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
    connectionTimeout: 15000,
    requestTimeout: 60000,
    options: {
      encrypt: bool(process.env.DB_ENCRYPT, false),
      trustServerCertificate: bool(process.env.DB_TRUST_SERVER_CERTIFICATE, true),
      enableArithAbort: true,
      ...(instanceName ? { instanceName } : {}),
    },
  };
  if (process.env.DB_DOMAIN) {
    // Windows (NTLM) kimlik doğrulama
    cfg.authentication = {
      type: 'ntlm',
      options: { domain: process.env.DB_DOMAIN, userName: process.env.DB_USER, password: process.env.DB_PASSWORD },
    };
  } else {
    cfg.user = process.env.DB_USER;
    cfg.password = process.env.DB_PASSWORD;
  }
  return cfg;
}

/** Günlük için bağlantı hedefi (şifresiz): sunucu:port/veritabanı */
export function dbTarget() {
  try { const c = config(); return `${c.server}${c.options.instanceName ? '\\' + c.options.instanceName : ''}:${c.port ?? 'instance'}/${c.database}`; } catch (e) { return e.message; }
}

let poolPromise = null;
export function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(config()).connect().catch((e) => {
      poolPromise = null;
      throw e;
    });
  }
  return poolPromise;
}

export async function closePool() {
  if (poolPromise) {
    const p = await poolPromise;
    poolPromise = null;
    await p.close();
  }
}

/** Bir transaction içinde iş çalıştırır; hata olursa geri alır. */
export async function withTx(fn) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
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

/**
 * Çok satırlı parametreli INSERT. SQL Server'ın 2100 parametre sınırına göre parçalara böler.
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

export { sql };
