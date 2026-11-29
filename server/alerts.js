import nodemailer from 'nodemailer';
import { T, getPool, sql, withTx } from './db.js';
import { loadAll } from './repo.js';
import { countDates, stockSummary, variance } from './stock.js';
import { MAIN, runInBranch } from './branch.js';
import { budgetProgress } from './budget.js';
import { aiEnabled } from './ai.js';
import { hasReportThisWeek, privacyOf, weeklyInsights } from './assistant.js';
import { affectedProducts, productFoodCosts } from './costing.js';
import { httpError } from './repo.js';
import { can } from './perms.js';
import { withBranchMins } from './branchStock.js';

/**
 * Fiyat ve maliyet alarmları.
 * Her değişiklikten kısa süre sonra (ve 15 dakikada bir) durum, son bilinen durumla (AlertState) karşılaştırılır:
 *   price     hammadde paket fiyatı %X ve üzeri arttı (etkilenen ürünlerle)
 *   foodcost  ürünün food cost'u uyarı eşiğinin üstüne çıktı
 *   stock     hammadde minimum stoğun altına indi
 *   variance  yeni sayım döneminde açıklanamayan kayıp eşiğin üstünde
 * Bildirimler uygulama içinde (kullanıcı bazında okundu) ve tercihe göre e-postayla (anında / günlük / haftalık özet) gider.
 */

export const KINDS = ['price', 'foodcost', 'stock', 'variance', 'budget', 'insight'];
export const KIND_LABEL = { price: 'Hammadde zammı', foodcost: 'Food cost eşiği', stock: 'Düşük stok', variance: 'Sayım kaybı', budget: 'Bütçe sapması', insight: 'Haftalık içgörü' };
/** Varsayılan rollerin ilk açılıştaki bildirim türleri; diğer roller tümünü alır */
const ROLE_KINDS = {
  admin: KINDS, chef: ['price', 'foodcost'], purchasing: ['price', 'stock', 'variance', 'budget'], viewer: ['price', 'foodcost', 'stock', 'variance', 'budget', 'insight'], cashier: [],
};
/** Raporları göremeyen rol bildirim almaz; görebilen her türü seçebilir */
const allowedKinds = (user) => (can(user, 'reports') ? KINDS : []);
export const EMAIL_MODES = ['off', 'instant', 'daily', 'weekly'];
const p1 = (v) => `%${(Math.round(v * 10) / 10).toLocaleString('tr-TR')}`;
const money = (v) => `${(Math.round(v * 100) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;

// ---------------------------------------------------------------- tercihler
export function prefsOf(user, raw) {
  let p = {};
  try { p = raw ? JSON.parse(raw) : {}; } catch { /* bozuk tercih → varsayılan */ }
  const allowed = allowedKinds(user);
  const kinds = (Array.isArray(p.kinds) ? p.kinds : ROLE_KINDS[user.role] ?? KINDS).filter((k) => allowed.includes(k));
  return { kinds, allowed, emailMode: EMAIL_MODES.includes(p.emailMode) ? p.emailMode : 'off' };
}

export async function getPrefs(user) {
  const pool = await getPool();
  const r = (await pool.request().input('id', sql.NVarChar(64), user.id).query(`SELECT Email, NotifyPrefs FROM ${T('Users')} WHERE Id=@id`)).recordset[0];
  return { email: r?.Email ?? '', ...prefsOf(user, r?.NotifyPrefs), smtp: mailEnabled() };
}

export async function setPrefs(user, { email, kinds, emailMode }) {
  const e = String(email ?? '').trim();
  if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw httpError(400, 'Geçersiz e-posta adresi');
  if (emailMode && !EMAIL_MODES.includes(emailMode)) throw httpError(400, 'Geçersiz e-posta sıklığı');
  if (emailMode && emailMode !== 'off' && !e) throw httpError(400, 'E-posta bildirimi için adres girin');
  const allowed = allowedKinds(user);
  const prefs = { kinds: (Array.isArray(kinds) ? kinds : allowed).filter((k) => allowed.includes(k)), emailMode: emailMode ?? 'off' };
  const pool = await getPool();
  await pool.request().input('id', sql.NVarChar(64), user.id).input('e', sql.NVarChar(200), e || null).input('p', sql.NVarChar(sql.MAX), JSON.stringify(prefs))
    .query(`UPDATE ${T('Users')} SET Email=@e, NotifyPrefs=@p WHERE Id=@id`);
  return getPrefs(user);
}

// ---------------------------------------------------------------- bildirim listesi
export async function listNotifications(user, { limit = 40 } = {}) {
  const { kinds } = await getPrefs(user);
  if (!kinds.length) return { items: [], unread: 0 };
  const pool = await getPool();
  const rq = pool.request().input('u', sql.NVarChar(64), user.id).input('lim', sql.Int, Math.min(Math.max(Number(limit) || 40, 1), 200));
  kinds.forEach((k, i) => rq.input(`k${i}`, sql.NVarChar(20), k));
  const inK = kinds.map((_, i) => `@k${i}`).join(',');
  const r = await rq.query(`
    SELECT TOP (@lim) n.*, CASE WHEN r.UserId IS NULL THEN 0 ELSE 1 END AS IsRead
    FROM ${T('Notifications')} n LEFT JOIN ${T('NotificationReads')} r ON r.NotificationId = n.Id AND r.UserId = @u
    WHERE n.Kind IN (${inK}) ORDER BY n.At DESC, n.Id DESC;
    SELECT COUNT(*) AS c FROM ${T('Notifications')} n
    WHERE n.Kind IN (${inK}) AND n.At > DATEADD(day, -60, SYSUTCDATETIME())
      AND NOT EXISTS (SELECT 1 FROM ${T('NotificationReads')} r WHERE r.NotificationId = n.Id AND r.UserId = @u)`);
  return {
    items: r.recordsets[0].map((x) => ({
      id: x.Id, at: x.At.toISOString(), kind: x.Kind, severity: x.Severity, title: x.Title, body: x.Body ?? '', link: x.Link ?? '', read: !!x.IsRead,
    })),
    unread: r.recordsets[1][0].c,
  };
}

export async function markRead(user, { ids, all } = {}) {
  const pool = await getPool();
  if (all) {
    const { kinds } = await getPrefs(user);
    if (!kinds.length) return;
    const rq = pool.request().input('u', sql.NVarChar(64), user.id);
    kinds.forEach((k, i) => rq.input(`k${i}`, sql.NVarChar(20), k));
    await rq.query(`INSERT INTO ${T('NotificationReads')} (NotificationId, UserId)
      SELECT n.Id, @u FROM ${T('Notifications')} n WHERE n.Kind IN (${kinds.map((_, i) => `@k${i}`).join(',')})
        AND NOT EXISTS (SELECT 1 FROM ${T('NotificationReads')} r WHERE r.NotificationId = n.Id AND r.UserId = @u)`);
    return;
  }
  for (const id of (ids ?? []).slice(0, 200)) {
    await pool.request().input('n', sql.Int, Number(id)).input('u', sql.NVarChar(64), user.id).query(`
      IF EXISTS (SELECT 1 FROM ${T('Notifications')} WHERE Id=@n) AND NOT EXISTS (SELECT 1 FROM ${T('NotificationReads')} WHERE NotificationId=@n AND UserId=@u)
        INSERT INTO ${T('NotificationReads')} (NotificationId, UserId) VALUES (@n, @u)`);
  }
}

// ---------------------------------------------------------------- e-posta
let transport = null;
/** Testler için: SMTP_HOST=json iken gönderilen e-postalar burada birikir */
export const outbox = [];
export const mailEnabled = () => !!process.env.SMTP_HOST;
function mailer() {
  if (!mailEnabled()) return null;
  if (!transport) {
    transport = process.env.SMTP_HOST === 'json'
      ? nodemailer.createTransport({ jsonTransport: true })
      : nodemailer.createTransport({
        host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true' || process.env.SMTP_PORT === '465',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
  }
  return transport;
}

async function sendMail(to, subject, text) {
  const t = mailer();
  if (!t || !to) return false;
  const msg = { from: process.env.SMTP_FROM || process.env.SMTP_USER || 'maliyet@localhost', to, subject, text };
  try {
    await t.sendMail(msg);
    if (process.env.SMTP_HOST === 'json') outbox.push(msg);
    return true;
  } catch (e) {
    console.error('[alarm] e-posta gönderilemedi:', e.message);
    return false;
  }
}

const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
const fmtNote = (n) => `• ${n.title}${n.body ? `\n  ${n.body.replace(/\n/g, '\n  ')}` : ''}${appUrl() && n.link ? `\n  ${appUrl()}/#${n.link}` : ''}`;

async function activeRecipients() {
  const pool = await getPool();
  const r = await pool.request().query(`SELECT Id, Username, DisplayName, Role, Email, NotifyPrefs FROM ${T('Users')} WHERE Active=1 AND Email IS NOT NULL`);
  return r.recordset.map((u) => {
    const user = { id: u.Id, role: u.Role, displayName: u.DisplayName };
    return { user, email: u.Email, ...prefsOf(user, u.NotifyPrefs) };
  });
}

async function emailInstant(created, business) {
  if (!mailEnabled() || !created.length) return;
  for (const r of await activeRecipients()) {
    if (r.emailMode !== 'instant') continue;
    const mine = created.filter((n) => r.kinds.includes(n.kind));
    if (!mine.length) continue;
    const subject = mine.length === 1 ? `${business}: ${mine[0].title}` : `${business}: ${mine.length} yeni maliyet uyarısı`;
    await sendMail(r.email, subject, `Merhaba ${r.user.displayName},\n\n${mine.map(fmtNote).join('\n\n')}\n\n— Maliyet Yönetimi`);
  }
}

/** Günlük (her sabah 08:00 sonrası) ve haftalık (pazartesi) özet */
export async function sendDigests(now = new Date(), business = 'Restoran') {
  if (!mailEnabled()) return 0;
  const local = new Date(now.getTime() + 3 * 3600000); // Türkiye saati (UTC+3)
  if (local.getUTCHours() < 8) return 0;
  const today = local.toISOString().slice(0, 10);
  let sent = 0;
  const pool = await getPool();
  for (const r of await activeRecipients()) {
    if (r.emailMode !== 'daily' && !(r.emailMode === 'weekly' && local.getUTCDay() === 1)) continue;
    if (!r.kinds.length) continue;
    const key = `digest:${r.user.id}`;
    const last = (await pool.request().input('k', sql.NVarChar(200), key).query(`SELECT Value FROM ${T('AlertState')} WHERE StateKey=@k`)).recordset[0]?.Value;
    if (last === today) continue;
    const since = last ? new Date(`${last}T05:00:00Z`) : new Date(now.getTime() - (r.emailMode === 'weekly' ? 7 : 1) * 86400000);
    const rq = pool.request().input('s', sql.DateTime2, since);
    r.kinds.forEach((k, i) => rq.input(`k${i}`, sql.NVarChar(20), k));
    const items = (await rq.query(`SELECT TOP 100 * FROM ${T('Notifications')} WHERE At > @s AND Kind IN (${r.kinds.map((_, i) => `@k${i}`).join(',')}) ORDER BY At DESC`)).recordset
      .map((x) => ({ title: x.Title, body: x.Body, link: x.Link, kind: x.Kind }));
    await setState(pool, key, today);
    if (!items.length) continue;
    const label = r.emailMode === 'weekly' ? 'Haftalık' : 'Günlük';
    const groups = KINDS.map((k) => [k, items.filter((i) => i.kind === k)]).filter(([, l]) => l.length);
    const body = groups.map(([k, l]) => `${KIND_LABEL[k]} (${l.length})\n${l.map(fmtNote).join('\n')}`).join('\n\n');
    if (await sendMail(r.email, `${business}: ${label} maliyet özeti (${items.length} uyarı)`, `Merhaba ${r.user.displayName},\n\n${body}\n\n— Maliyet Yönetimi`)) sent++;
  }
  return sent;
}

export async function sendTestMail(user) {
  const p = await getPrefs(user);
  if (!mailEnabled()) throw httpError(400, 'SMTP ayarlı değil (.env: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM)');
  if (!p.email) throw httpError(400, 'Önce e-posta adresinizi kaydedin');
  if (!(await sendMail(p.email, 'Maliyet Yönetimi: deneme e-postası', `Merhaba ${user.displayName},\n\nBildirim e-postaları çalışıyor.`))) throw httpError(502, 'E-posta gönderilemedi; SMTP ayarlarını kontrol edin');
}

// ---------------------------------------------------------------- durum ve değerlendirme
async function setState(pool, key, value) {
  await pool.request().input('k', sql.NVarChar(200), key).input('v', sql.NVarChar(sql.MAX), String(value)).query(`
    UPDATE ${T('AlertState')} SET Value=@v, UpdatedAt=SYSUTCDATETIME() WHERE StateKey=@k;
    IF @@ROWCOUNT = 0 INSERT INTO ${T('AlertState')} (StateKey, Value) VALUES (@k, @v);`);
}

const stockValue = (i) => (i.packagePrice * (1 + (i.vatPct || 0) / 100)) / (i.packageSize || 1);

/**
 * Durumu son bilinen durumla karşılaştırır, gereken bildirimleri oluşturur.
 * İlk çalışmada (durum boşken) yalnızca mevcut durumu kaydeder, bildirim üretmez.
 */
export async function evaluateAlerts() {
  const pool = await getPool();
  const data = await loadAll();
  const s = data.settings ?? {};
  const st = new Map((await pool.request().query(`SELECT StateKey, Value FROM ${T('AlertState')} WHERE StateKey NOT LIKE 'digest:%'`)).recordset.map((r) => [r.StateKey, r.Value]));
  const first = !st.has('init');
  const next = new Map();
  const notes = [];
  const fcNow = productFoodCosts(data);
  const warn = Number(s.warningFoodCostPct ?? 35);

  // 1) hammadde zammı
  const pricePct = Number(s.alertPriceIncreasePct ?? 10);
  const ingById = new Map(data.ingredients.map((i) => [i.id, i]));
  const raised = [];
  for (const i of data.ingredients) {
    const k = `price:${i.id}`;
    const prev = st.has(k) ? Number(st.get(k)) : null;
    next.set(k, i.packagePrice);
    if (!first && pricePct > 0 && prev && prev > 0 && i.packagePrice >= prev * (1 + pricePct / 100) - 1e-9) raised.push({ i, prev });
  }
  for (const { i, prev } of raised.slice(0, 15)) {
    const pct = ((i.packagePrice - prev) / prev) * 100;
    const before = { ...data, ingredients: data.ingredients.map((x) => (x.id === i.id ? { ...x, packagePrice: prev } : x)) };
    const fcBefore = productFoodCosts(before);
    const aff = [...affectedProducts(data, new Set([i.id]))].map((id) => fcNow.get(id)).filter(Boolean)
      .sort((a, b) => (b.foodCostPct ?? 0) - (a.foodCostPct ?? 0));
    const lines = aff.slice(0, 8).map((p) => {
      const b = fcBefore.get(p.productId);
      return `${p.name}: maliyet ${money(b?.cost ?? p.cost)} → ${money(p.cost)}${p.foodCostPct !== null ? `, food cost ${p1(b?.foodCostPct ?? p.foodCostPct)} → ${p1(p.foodCostPct)}` : ''}`;
    });
    notes.push({
      kind: 'price', severity: pct >= pricePct * 2 ? 'high' : 'medium',
      title: `${i.name} ${p1(pct)} zamlandı (${money(prev)} → ${money(i.packagePrice)})`,
      body: aff.length ? `Etkilenen ${aff.length} ürün${aff.length > 8 ? ' (en yüksek food cost 8)' : ''}:\n${lines.join('\n')}` : 'Menüdeki ürünlerde kullanılmıyor.',
      link: `/hammaddeler?id=${i.id}`, dedup: `price:${i.id}:${i.packagePrice}`,
    });
  }
  if (raised.length > 15) notes.push({ kind: 'price', severity: 'medium', title: `${raised.length - 15} hammaddede daha %${pricePct}+ zam`, body: raised.slice(15, 40).map((x) => x.i.name).join(', '), link: '/hammaddeler' });

  // 2) food cost eşiği
  if (s.alertFoodCost !== false) {
    const crossed = [];
    for (const [id, p] of fcNow) {
      const k = `fc:${id}`;
      const now = p.foodCostPct !== null && p.foodCostPct > (p.warn ?? warn) ? 'bad' : 'ok';
      next.set(k, now);
      if (!first && now === 'bad' && st.get(k) === 'ok') crossed.push(p);
    }
    crossed.sort((a, b) => b.foodCostPct - a.foodCostPct);
    if (crossed.length === 1) {
      const p = crossed[0];
      notes.push({ kind: 'foodcost', severity: 'high', title: `${p.name} food cost ${p1(p.foodCostPct)} (eşik ${p1(p.warn ?? warn)})`, body: `Maliyet ${money(p.cost)}, satış fiyatı ${money(p.price)}.`, link: `/urunler/${p.productId}` });
    } else if (crossed.length > 1) {
      notes.push({
        kind: 'foodcost', severity: 'high', title: `${crossed.length} ürünün food cost'u ${p1(warn)} eşiğini aştı`,
        body: crossed.slice(0, 12).map((p) => `${p.name}: ${p1(p.foodCostPct)} (maliyet ${money(p.cost)}, fiyat ${money(p.price)})`).join('\n'), link: '/urunler',
      });
    }
  } else for (const id of fcNow.keys()) next.set(`fc:${id}`, st.get(`fc:${id}`) ?? 'ok');

  // 3–4) şube bazında: düşük stok ve sayım kaybı (birden çok şube varsa başlıkta şube adı)
  const branches = (await getPool().then((pool) => pool.request().query(`SELECT Id, Name FROM ${T('Branches')} WHERE Active=1 ORDER BY SortOrder, Name`))).recordset;
  const multi = branches.length > 1;
  for (const branch of branches.length ? branches : [{ Id: MAIN, Name: '' }]) {
    const bk = (k) => (branch.Id === MAIN ? k : k.replace(':', `:${branch.Id}:`));
    const tag = multi ? `${branch.Name}: ` : '';
    // yeni eklenen şubenin ilk değerlendirmesi sessizdir (mevcut durum bildirim yağdırmaz)
    const bFirst = first || (branch.Id !== MAIN && !st.has(`binit:${branch.Id}`));
    next.set(`binit:${branch.Id}`, '1');
    await runInBranch(branch.Id, async () => {
      if (s.alertLowStock !== false) {
        const stock = new Map((await stockSummary()).map((r) => [r.ingredientId, r.qty]));
        const low = [];
        for (const i of await withBranchMins(data.ingredients, branch.Id)) {
          if (!(i.minStock > 0)) continue;
          const k = bk(`stock:${i.id}`);
          const q = stock.get(i.id) ?? 0;
          const now = q < i.minStock ? 'low' : 'ok';
          next.set(k, now);
          if (!bFirst && now === 'low' && st.get(k) !== 'low') low.push({ i, q });
        }
        if (low.length) {
          const unit = (i, v) => {
            const big = Math.abs(v) >= 1000 && (i.unit === 'g' || i.unit === 'ml');
            return big ? `${(Math.round(v / 10) / 100).toLocaleString('tr-TR')} ${i.unit === 'g' ? 'kg' : 'lt'}` : `${(Math.round(v * 100) / 100).toLocaleString('tr-TR')} ${i.unit}`;
          };
          notes.push({
            kind: 'stock', severity: low.some((x) => x.q <= 0) ? 'high' : 'medium',
            title: tag + (low.length === 1 ? `${low[0].i.name} minimum stoğun altında` : `${low.length} hammadde minimum stoğun altında`),
            body: low.slice(0, 15).map(({ i, q }) => `${i.name}: ${unit(i, q)} (min. ${unit(i, i.minStock)})`).join('\n'), link: '/siparis',
          });
        }
      }

      // 4) sayım kaybı (yeni sayım dönemi)
      const varPct = Number(s.alertVariancePct ?? 10);
      const dates = (await countDates()).map((d) => d.date);
      if (dates.length >= 2) {
        const [to, from] = dates;
        const k = bk(`variance:${from}:${to}`);
        next.set(k, '1');
        if (!bFirst && !st.has(k) && varPct > 0) {
          const rows = (await variance({ from, to })).map((r) => ({ ...r, ing: ingById.get(r.ingredientId) })).filter((r) => r.ing && r.counted && r.sold > 0);
          const bad = rows.map((r) => ({ ...r, value: r.unexplained * stockValue(r.ing), pct: (r.unexplained / r.sold) * 100 }))
            .filter((r) => r.pct > varPct && r.value >= 50).sort((a, b) => b.value - a.value);
          if (bad.length) {
            const total = bad.reduce((a, r) => a + r.value, 0);
            notes.push({
              kind: 'variance', severity: 'high', title: `${tag}Sayım ${from.slice(8)}.${from.slice(5, 7)}–${to.slice(8)}.${to.slice(5, 7)}: ${bad.length} hammaddede açıklanamayan kayıp (${money(total)})`,
              body: bad.slice(0, 10).map((r) => `${r.ing.name}: ${money(r.value)} (teorik tüketimin ${p1(r.pct)}'i)`).join('\n'), link: '/varyans',
            });
          }
        }
      }

      // 5) bütçe sapması (bu ay): ay sonu tahmini food cost hedefi 1 puandan fazla aşıyor / alış bütçeyi aşacak
      const bp = await budgetProgress({});
      if (bp.target && bp.elapsed >= 7 && bp.actual.revenue > 0) {
        const checks = [];
        if (bp.target.foodCostPct && bp.actual.foodCostPct !== null) {
          checks.push({ key: 'fc', over: bp.actual.foodCostPct > bp.target.foodCostPct + 1,
            title: `${tag}Bu gidişle ay sonu food cost ${p1(bp.actual.foodCostPct)}, hedef ${p1(bp.target.foodCostPct)}`,
            body: `Ay içi ciro ${money(bp.actual.revenue)}, satış maliyeti ${money(bp.actual.cost)}.` });
        }
        if (bp.target.purchases && bp.forecast) {
          checks.push({ key: 'buy', over: bp.forecast.purchases > bp.target.purchases,
            title: `${tag}Satın alma bu gidişle ay sonu ${money(bp.forecast.purchases)}, bütçe ${money(bp.target.purchases)}`,
            body: `Şu ana kadar ${money(bp.actual.purchases)} (${bp.elapsed}/${bp.daysInMonth} gün).` });
        }
        for (const c of checks) {
          const k = bk(`budget:${c.key}:${bp.month}`);
          const now = c.over ? 'over' : 'ok';
          next.set(k, now);
          if (!bFirst && now === 'over' && st.get(k) !== 'over') notes.push({ kind: 'budget', severity: 'medium', title: c.title, body: c.body, link: '/butce' });
        }
      }
    });
  }
  next.set('init', '1');

  // kaydet
  const created = [];
  await withTx(async (tx) => {
    for (const n of notes) {
      const r = await new sql.Request(tx).input('k', sql.NVarChar(20), n.kind).input('s', sql.NVarChar(10), n.severity).input('t', sql.NVarChar(300), n.title.slice(0, 300))
        .input('b', sql.NVarChar(sql.MAX), n.body ?? null).input('l', sql.NVarChar(300), n.link ?? null)
        .query(`INSERT INTO ${T('Notifications')} (Kind, Severity, Title, Body, Link) OUTPUT INSERTED.Id VALUES (@k, @s, @t, @b, @l)`);
      created.push({ ...n, id: r.recordset[0].Id });
    }
    for (const [k, v] of next) {
      if (st.get(k) === String(v)) continue;
      await new sql.Request(tx).input('k', sql.NVarChar(200), k).input('v', sql.NVarChar(sql.MAX), String(v)).query(`
        UPDATE ${T('AlertState')} SET Value=@v, UpdatedAt=SYSUTCDATETIME() WHERE StateKey=@k;
        IF @@ROWCOUNT = 0 INSERT INTO ${T('AlertState')} (StateKey, Value) VALUES (@k, @v);`);
    }
  });
  await emailInstant(created, s.businessName || 'Restoran');
  return created;
}

// ---------------------------------------------------------------- zamanlayıcı
let timer = null, running = false, again = false;
/** Değişikliklerden sonra çağrılır; 2 sn içinde gelen değişiklikler tek değerlendirmede birleşir */
export function scheduleAlerts(delay = 2000) {
  if (process.env.ALERTS === 'off') return;
  clearTimeout(timer);
  timer = setTimeout(runSafe, delay);
  timer.unref?.();
}
async function runSafe() {
  if (running) { again = true; return; }
  running = true;
  try { await evaluateAlerts(); } catch (e) { console.error('[alarm] değerlendirme hatası:', e.message); }
  running = false;
  if (again) { again = false; scheduleAlerts(500); }
}

/** Haftalık içgörü raporu: ayarda açıksa pazartesi 08:00'dan sonra her aktif şube için bir kez (yapay zeka anahtarı gerekir) */
export async function weeklyReports(now = new Date()) {
  if (!aiEnabled()) return 0;
  const data = await loadAll();
  if (!privacyOf(data.settings).weeklyReport) return 0;
  const local = new Date(now.getTime() + 3 * 3600000);
  if (local.getUTCDay() !== 1 || local.getUTCHours() < 8) return 0;
  const pool = await getPool();
  const branches = (await pool.request().query(`SELECT Id, Name FROM ${T('Branches')} WHERE Active=1 ORDER BY SortOrder, Name`)).recordset;
  let made = 0;
  for (const b of branches) {
    await runInBranch(b.Id, async () => {
      if (await hasReportThisWeek()) return;
      const r = await weeklyInsights(null);
      made++;
      const first = r.text.split('\n').find((l) => l.trim() && !l.startsWith('#'))?.replace(/[*#]/g, '').trim() ?? '';
      const n = { kind: 'insight', severity: 'low', title: `${branches.length > 1 ? `${b.Name}: ` : ''}Haftalık içgörü raporu hazır`, body: first.slice(0, 400), link: '/asistan' };
      const ins = await pool.request().input('k', sql.NVarChar(20), n.kind).input('s', sql.NVarChar(10), n.severity).input('t', sql.NVarChar(300), n.title)
        .input('b', sql.NVarChar(sql.MAX), n.body).input('l', sql.NVarChar(300), n.link)
        .query(`INSERT INTO ${T('Notifications')} (Kind, Severity, Title, Body, Link) OUTPUT INSERTED.Id VALUES (@k, @s, @t, @b, @l)`);
      await emailInstant([{ ...n, id: ins.recordset[0].Id }], data.settings.businessName || 'Restoran');
    });
  }
  return made;
}

export function startAlertLoop() {
  scheduleAlerts(1000);
  const iv = setInterval(async () => {
    await runSafe();
    try { await weeklyReports(); } catch (e) { console.error('[asistan] haftalık rapor hatası:', e.message); }
    try { await sendDigests(new Date(), (await loadAll()).settings?.businessName); } catch (e) { console.error('[alarm] özet hatası:', e.message); }
  }, 15 * 60000);
  iv.unref?.();
}
