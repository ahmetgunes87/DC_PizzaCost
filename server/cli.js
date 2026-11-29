/**
 * Veritabanı komutları:
 *   node server/cli.js migrate         -> şema ve tabloları oluşturur (eksikleri)
 *   node server/cli.js seed            -> veritabanı boşsa Excel başlangıç verisini yükler
 *   node server/cli.js seed --force    -> TÜM veriyi silip başlangıç verisini yükler
 *   node server/cli.js check           -> bağlantıyı test eder
 */
import 'dotenv/config';
import { closePool, getPool, SCHEMA } from './db.js';
import { migrate } from './schema.js';
import { isEmpty, loadAll, readSeed, replaceAll } from './repo.js';

const [cmd, flag] = process.argv.slice(2);

async function main() {
  const pool = await getPool();
  const info = (await pool.request().query('SELECT DATABASE() AS db, VERSION() AS ver')).recordset[0];
  console.log(`Bağlandı: MySQL ${info.ver} / ${info.db} (tablo öneki: ${SCHEMA}_)`);
  if (cmd === 'check') return;
  if (cmd === 'migrate' || cmd === 'seed') await migrate();
  if (cmd === 'seed') {
    if (!(await isEmpty()) && flag !== '--force') {
      console.log('Veritabanında zaten veri var. Üzerine yazmak için: npm run db:seed -- --force');
      return;
    }
    const t = Date.now();
    await replaceAll(readSeed());
    const d = await loadAll();
    console.log(`Yüklendi (${((Date.now() - t) / 1000).toFixed(1)} sn): ${d.ingredients.length} hammadde, ${d.subRecipes.length} ara reçete, ${d.products.length} ürün, ${d.menus.length} menü, ${d.toppings.length} topping`);
  }
  if (!['check', 'migrate', 'seed'].includes(cmd)) console.log('Kullanım: node server/cli.js check|migrate|seed [--force]');
}

main()
  .catch((e) => { console.error('HATA:', e.message); process.exitCode = 1; })
  .finally(() => closePool());
