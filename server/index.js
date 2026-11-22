import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPool } from './db.js';
import { migrate } from './schema.js';
import {
  COLLECTIONS, deleteEntity, httpError, isEmpty, loadAll, putEntity, putIssues, putSales, putSettings, readSeed, replaceAll,
} from './repo.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, '..', 'dist');
const PORT = Number(process.env.PORT || 3001);
const off = (v) => /^(0|false|no|hayir|hayır)$/i.test(v ?? '');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '25mb' }));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

app.get('/api/health', wrap(async (_req, res) => {
  const pool = await getPool();
  const r = await pool.request().query('SELECT @@VERSION AS v, DB_NAME() AS db');
  res.json({ ok: true, database: r.recordset[0].db, server: r.recordset[0].v.split('\n')[0] });
}));

app.get('/api/data', wrap(async (_req, res) => res.json(await loadAll())));

app.put('/api/settings', wrap(async (req, res) => { await putSettings(req.body); res.json({ ok: true }); }));
app.put('/api/sales', wrap(async (req, res) => { await putSales(req.body); res.json({ ok: true }); }));
app.put('/api/import-issues', wrap(async (req, res) => {
  if (!Array.isArray(req.body)) throw httpError(400, 'Dizi bekleniyor');
  await putIssues(req.body);
  res.json({ ok: true });
}));

/** Yedekten geri yükleme: tüm veri değiştirilir */
app.post('/api/import', wrap(async (req, res) => { await replaceAll(req.body); res.json(await loadAll()); }));

/** Excel'den aktarılan başlangıç verisine dön */
app.post('/api/reset', wrap(async (_req, res) => { await replaceAll(readSeed()); res.json(await loadAll()); }));

app.put('/api/:collection/:id', wrap(async (req, res) => {
  const { collection, id } = req.params;
  if (!COLLECTIONS.includes(collection)) throw httpError(404, `Bilinmeyen koleksiyon: ${collection}`);
  if (!req.body || req.body.id !== id) throw httpError(400, 'Gövdedeki id ile adres uyuşmuyor');
  const sort = Number(req.query.sort);
  await putEntity(collection, req.body, Number.isFinite(sort) ? sort : 0);
  res.json({ ok: true });
}));

app.delete('/api/:collection/:id', wrap(async (req, res) => {
  await deleteEntity(req.params.collection, req.params.id);
  res.json({ ok: true });
}));

app.use('/api', (_req, _res, next) => next(httpError(404, 'Bulunamadı')));

// Derlenmiş arayüz (npm run build sonrası)
if (existsSync(DIST)) {
  app.use(express.static(DIST, { index: 'index.html', maxAge: '1h' }));
  app.get('*', (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('[api]', err);
  res.status(status).json({ error: status >= 500 ? `Sunucu hatası: ${err.message}` : err.message });
});

async function start() {
  try {
    if (!off(process.env.DB_AUTO_MIGRATE)) {
      console.log('Veritabanı şeması kontrol ediliyor…');
      await migrate();
    }
    if (!off(process.env.DB_AUTO_SEED) && (await isEmpty())) {
      console.log('Veritabanı boş; Excel başlangıç verisi yükleniyor…');
      await replaceAll(readSeed());
      console.log('Başlangıç verisi yüklendi.');
    }
  } catch (e) {
    console.error('\nVeritabanına bağlanılamadı veya şema oluşturulamadı:\n ', e.message, '\n.env ayarlarını kontrol edin.\n');
  }
  app.listen(PORT, () => console.log(`API hazır: http://localhost:${PORT}${existsSync(DIST) ? '  (arayüz de buradan sunuluyor)' : ''}`));
}

start();
