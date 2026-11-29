import net from 'node:net';
import dns from 'node:dns/promises';

/** Tek bir TCP bağlantı denemesi: 'açık' | 'zaman aşımı' | hata kodu */
function probe(host, port, ms = 6000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (r) => { s.destroy(); resolve(r); };
    s.setTimeout(ms, () => done('zaman aşımı'));
    s.once('connect', () => done('açık'));
    s.once('error', (e) => done(e.code || e.message));
  });
}

/**
 * Veritabanına bağlanılamadığında barındırmanın dışarıya hangi adres/portlara çıkabildiğini günlüğe yazar
 * (ör. yalnızca 80/443'e izin veren ortamları ayırt etmek için).
 */
export async function logNetworkCheck(dbHost, dbPort) {
  const targets = [
    [dbHost, dbPort, 'veritabanı'],
    [dbHost, 443, 'veritabanı sunucusu, 443'],
    ['portquiz.net', dbPort, `genel internet, ${dbPort}`],
    ['portquiz.net', 443, 'genel internet, 443'],
    ['api.anthropic.com', 443, 'yapay zeka API'],
  ];
  let ip = '';
  try { ip = (await dns.lookup(dbHost)).address; } catch (e) { ip = `çözülemedi (${e.code})`; }
  console.log(`[ağ] ${dbHost} → ${ip}`);
  const results = await Promise.all(targets.map(async ([h, p, label]) => [label, h, p, await probe(h, p)]));
  for (const [label, h, p, r] of results) console.log(`[ağ] ${label.padEnd(26)} ${h}:${p} → ${r}`);
}
