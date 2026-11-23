import { randomUUID } from 'node:crypto';
import { T, getPool, sql } from './db.js';
import { httpError } from './repo.js';

/** Reçete fotoğrafları: tarayıcıda küçültülüp (en çok ~1600 px) base64 olarak gelir, veritabanında saklanır. */
const ID = sql.NVarChar(64);
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX = 4 * 1024 * 1024;

export async function saveImage({ mimeType, data, width, height } = {}, userName) {
  if (!TYPES.has(mimeType)) throw httpError(400, 'Yalnızca JPG, PNG veya WEBP yüklenebilir');
  const buf = Buffer.from(String(data ?? ''), 'base64');
  if (!buf.length) throw httpError(400, 'Görsel boş');
  if (buf.length > MAX) throw httpError(413, 'Görsel en çok 4 MB olabilir');
  // dosya imzası türle uyuşmalı (yanlış etiketlenmiş dosyaları reddet)
  const sig = buf.subarray(0, 12);
  const okSig = mimeType === 'image/jpeg' ? sig[0] === 0xff && sig[1] === 0xd8
    : mimeType === 'image/png' ? sig.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    : sig.subarray(0, 4).toString('latin1') === 'RIFF' && sig.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!okSig) throw httpError(400, 'Dosya içeriği görsel türüyle uyuşmuyor');
  const id = randomUUID();
  const pool = await getPool();
  await pool.request().input('id', ID, id).input('m', sql.NVarChar(50), mimeType).input('d', sql.VarBinary(sql.MAX), buf)
    .input('w', sql.Int, Number.isInteger(width) ? width : null).input('h', sql.Int, Number.isInteger(height) ? height : null)
    .input('by', sql.NVarChar(200), userName ?? null)
    .query(`INSERT INTO ${T('Images')} (Id, MimeType, Data, Width, Height, CreatedBy) VALUES (@id, @m, @d, @w, @h, @by)`);
  return { id, url: `/api/images/${id}` };
}

export async function getImage(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id ?? '')) throw httpError(404, 'Görsel bulunamadı');
  const pool = await getPool();
  const r = await pool.request().input('id', ID, id).query(`SELECT MimeType, Data FROM ${T('Images')} WHERE Id=@id`);
  if (!r.recordset.length) throw httpError(404, 'Görsel bulunamadı');
  return { mimeType: r.recordset[0].MimeType, data: r.recordset[0].Data };
}

/** Görsel çıktısı: yalnızca izinli resim türleri, içerik türü tahmini kapalı */
export function sendImage(res, img, cache = 'private, max-age=31536000, immutable') {
  res.setHeader('Content-Type', TYPES.has(img.mimeType) ? img.mimeType : 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', cache);
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.end(img.data);
}
