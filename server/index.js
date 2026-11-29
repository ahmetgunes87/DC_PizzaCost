import 'dotenv/config';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from './schema.js';
import { dbTarget } from './db.js';
import { logNetworkCheck } from './netcheck.js';
import { isEmpty, readSeed, replaceAll } from './repo.js';
import { rebuildVersions, versionsEmpty } from './audit.js';
import { SETUP_CODE_FILE, prepareSetup } from './auth.js';
import { ensureRoles } from './roles.js';
import { startAlertLoop } from './alerts.js';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, '..', 'dist');
// barındırma ortamı PORT'u sayı veya (IIS/iisnode) bağlantı adı olarak verebilir
const PORT = /^\d+$/.test(process.env.PORT ?? '') ? Number(process.env.PORT) : (process.env.PORT || 3001);
const off = (v) => /^(0|false|no|hayir|hayır)$/i.test(v ?? '');

async function start() {
  try {
    if (!off(process.env.DB_AUTO_MIGRATE)) {
      console.log(`Veritabanı şeması kontrol ediliyor… (${dbTarget()})`);
      await migrate();
    }
    // Excel başlangıç verisi yalnızca açıkça istenirse yüklenir (canlı ortamda ayar unutulursa veri basılmasın)
    if (/^(1|true|yes|evet)$/i.test(process.env.DB_AUTO_SEED ?? '') && (await isEmpty())) {
      console.log('Veritabanı boş; Excel başlangıç verisi yükleniyor…');
      await replaceAll(readSeed());
      console.log('Başlangıç verisi yüklendi.');
    }
    if (await versionsEmpty()) {
      const n = await rebuildVersions();
      console.log(`Kayıt sürümleri oluşturuldu (${n} kayıt).`);
    }
    await ensureRoles();
    if (await prepareSetup()) {
      console.log('\n================================================================');
      console.log(' Henüz kullanıcı yok. İlk yönetici hesabını oluşturmak için');
      console.log(' uygulamayı açın ve kurulum kodunu girin. Kod şu dosyada:');
      console.log(` ${SETUP_CODE_FILE}`);
      console.log('================================================================\n');
    }
    if (process.env.BASIC_AUTH_USER && process.env.BASIC_AUTH_PASSWORD) console.log('Basic Auth koruması açık.');
  } catch (e) {
    console.error('\nVeritabanına bağlanılamadı veya şema oluşturulamadı:\n ', e.message, '\n.env ayarlarını kontrol edin.\n');
    if (/ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|Failed to connect/i.test(`${e.code} ${e.message}`)) {
      const t = dbTarget().split('/')[0];
      const i = t.lastIndexOf(':');
      await logNetworkCheck(t.slice(0, i), Number(t.slice(i + 1))).catch(() => {});
    }
  }
  if (process.env.ALERTS !== 'off') startAlertLoop();
  createApp().listen(PORT, () => console.log(`API hazır: http://localhost:${PORT}${existsSync(DIST) ? '  (arayüz de buradan sunuluyor)' : ''}`));
}

start();
