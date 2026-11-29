import { loadAll } from './repo.js';
import { getImage, sendImage } from './images.js';

/**
 * Herkese açık dijital (QR) menü. Giriş gerektirmez; yalnızca menü verisi çıkar (maliyet, tedarikçi, reçete asla).
 * Adres: /qr/<token>/<menuId>?masa=5&lang=en — token Ayarlar'da üretilir, değiştirilince eski QR'lar geçersiz olur.
 * Fiyatlar her istekte veritabanından okunur; fiyat değişince menü kendiliğinden güncellenir.
 */

const ALLERGEN = {
  gluten: ['Gluten', 'Gluten'], crustacean: ['Kabuklu deniz ürünleri', 'Crustaceans'], egg: ['Yumurta', 'Egg'], fish: ['Balık', 'Fish'],
  peanut: ['Yer fıstığı', 'Peanuts'], soy: ['Soya', 'Soy'], milk: ['Süt', 'Milk'], nuts: ['Sert kabuklu meyveler', 'Tree nuts'],
  celery: ['Kereviz', 'Celery'], mustard: ['Hardal', 'Mustard'], sesame: ['Susam', 'Sesame'], sulphite: ['Sülfit', 'Sulphites'],
  lupin: ['Acı bakla', 'Lupin'], mollusc: ['Yumuşakçalar', 'Molluscs'],
};
const T = {
  tr: { allergens: 'Alerjenler', kcal: 'kcal', table: 'Masa', empty: 'Bu menüde şu an ürün yok.', note: 'Alerjen bilgisi için lütfen personelimize danışın.', lang: 'English', notFound: 'Menü bulunamadı' },
  en: { allergens: 'Allergens', kcal: 'kcal', table: 'Table', empty: 'No items on this menu right now.', note: 'Please ask our staff about allergens.', lang: 'Türkçe', notFound: 'Menu not found' },
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COLOR_RE = /^#[0-9a-f]{6}$/i;

function basisFactor(unit, q) {
  if (unit === 'g' || unit === 'ml') return q / 100;
  if (unit === 'kg' || unit === 'lt') return q * 10;
  if (unit === 'cl') return q / 10;
  return q;
}

/** Ürünün bir porsiyonundaki alerjenler ve kalorisi (istemcideki lib/nutrition.ts ile aynı kural) */
function nutritionOf(data, productId) {
  const ing = new Map(data.ingredients.map((i) => [i.id, i]));
  const sub = new Map(data.subRecipes.map((s) => [s.id, s]));
  const prod = new Map(data.products.map((p) => [p.id, p]));
  const allergens = new Set();
  let kcal = 0, known = 0, total = 0, unknownAllergen = false;
  const walk = (lines, f, depth) => {
    if (depth > 25) return;
    for (const l of lines) {
      if (!l.refId || l.type === 'fixed') continue;
      const q = l.qty * f;
      if (l.type === 'ingredient') {
        const i = ing.get(l.refId);
        if (!i) continue;
        total++;
        if (Array.isArray(i.allergens)) i.allergens.forEach((a) => allergens.add(a)); else unknownAllergen = true;
        if (i.nutrition && i.nutrition.kcal !== null && i.nutrition.kcal !== undefined) { kcal += i.nutrition.kcal * basisFactor(i.unit, q); known++; }
      } else if (l.type === 'sub') {
        const s = sub.get(l.refId);
        if (s && s.yieldQty) walk(s.lines, q / s.yieldQty, depth + 1);
      } else if (l.type === 'product') {
        const p = prod.get(l.refId);
        if (p) walk(p.lines, q / (p.portions || 1), depth + 1);
      }
    }
  };
  const p = prod.get(productId);
  if (p) walk(p.lines, 1 / (p.portions || 1), 0);
  // kalori yalnızca tüm malzemelerin değeri girilmişse gösterilir (eksik toplam yanıltıcı olur)
  return { allergens: [...allergens], kcal: total && known === total ? Math.round(kcal) : null, allergensComplete: !unknownAllergen };
}

const imageId = (url) => (/^\/api\/images\/([0-9a-f-]{36})$/i.exec(url ?? '') ?? [])[1] ?? null;

function config(data, token) {
  const q = data.settings?.qrMenu;
  if (!q?.enabled || !q.token || q.token !== token) return null;
  return q;
}

/** Görünür menüler: ayarlarda seçilenler (boşsa hepsi) */
const visibleMenus = (data, q) => data.menus.filter((m) => !q.menuIds?.length || q.menuIds.includes(m.id));

export async function menuData(token, menuId, lang = 'tr') {
  const data = await loadAll();
  const q = config(data, token);
  if (!q) return null;
  const menus = visibleMenus(data, q);
  const menu = menus.find((m) => m.id === menuId) ?? (menuId ? null : menus[0]);
  if (!menu) return null;
  const prod = new Map(data.products.map((p) => [p.id, p]));
  const en = lang === 'en';
  const categories = menu.categories.map((c) => ({
    name: c.name,
    items: c.items.map((it) => {
      const p = prod.get(it.productId);
      if (!p || p.archived || it.hidden || it.price === null || it.price === undefined) return null;
      const n = q.showAllergens === false && q.showCalories === false ? null : nutritionOf(data, p.id);
      const img = imageId(p.imageUrl);
      return {
        name: (en && p.card?.nameEn) || p.name,
        description: (en && p.card?.descriptionEn) || p.card?.description || '',
        price: it.price,
        image: img && q.showImages !== false ? `/qr/${encodeURIComponent(token)}/img/${img}` : null,
        allergens: q.showAllergens === false || !n ? [] : n.allergens.map((a) => ALLERGEN[a]?.[en ? 1 : 0] ?? a),
        kcal: q.showCalories === false || !n ? null : n.kcal,
      };
    }).filter(Boolean),
  })).filter((c) => c.items.length);
  return {
    title: q.title || data.settings.businessName || 'Menü', menuName: menu.name, currency: data.settings.currency || '₺',
    color: COLOR_RE.test(q.color ?? '') ? q.color : '#ea580c', logo: imageId(q.logoUrl) ? `/qr/${encodeURIComponent(token)}/img/${imageId(q.logoUrl)}` : null,
    footer: (en && q.footerEn) || q.footer || '', english: q.english !== false,
    menus: menus.map((m) => ({ id: m.id, name: m.name })), menuId: menu.id, categories,
  };
}

/** Yalnızca görünür bir ürünün veya logonun fotoğrafı açılabilir */
export async function menuImage(token, id) {
  const data = await loadAll();
  const q = config(data, token);
  if (!q) return null;
  const allowed = new Set([imageId(q.logoUrl)]);
  const visible = new Set(visibleMenus(data, q).flatMap((m) => m.categories.flatMap((c) => c.items.filter((i) => !i.hidden).map((i) => i.productId))));
  data.products.forEach((p) => { if (visible.has(p.id) && !p.archived) allowed.add(imageId(p.imageUrl)); });
  if (!allowed.has(id)) return null;
  return getImage(id);
}

const fmtPrice = (v, cur) => `${Number(v).toLocaleString('tr-TR', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })} ${cur}`;

export function renderMenu(m, { token, lang, table }) {
  const t = T[lang] ?? T.tr;
  const q = (extra) => { const u = new URLSearchParams({ ...(table ? { masa: table } : {}), ...extra }); const s = u.toString(); return s ? `?${s}` : ''; };
  const base = `/qr/${encodeURIComponent(token)}`;
  const cats = m.categories.map((c, k) => `
    <section id="c${k}"><h2>${esc(c.name)}</h2>
      ${c.items.map((i) => `
        <article class="item${i.image ? ' has-img' : ''}">
          ${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy">` : ''}
          <div class="body">
            <div class="row"><h3>${esc(i.name)}</h3><span class="price">${esc(fmtPrice(i.price, m.currency))}</span></div>
            ${i.description ? `<p class="desc">${esc(i.description)}</p>` : ''}
            ${i.allergens.length || i.kcal !== null ? `<p class="meta">${i.allergens.length ? `<span class="al">${esc(t.allergens)}: ${i.allergens.map(esc).join(', ')}</span>` : ''}${i.kcal !== null ? `<span>${i.kcal} ${t.kcal}</span>` : ''}</p>` : ''}
          </div>
        </article>`).join('')}
    </section>`).join('');
  return `<!doctype html><html lang="${lang === 'en' ? 'en' : 'tr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.title)} · ${esc(m.menuName)}</title><meta name="robots" content="noindex">
<style>
:root{--c:${m.color};--bg:#faf9f7;--fg:#1c1917;--mut:#78716c;--card:#fff;--line:#e7e5e4}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#f5f5f4;--mut:#a8a29e;--card:#1c1917;--line:#292524}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{background:var(--c);color:#fff;padding:20px 16px 14px;text-align:center}header img{max-height:64px;max-width:180px;display:block;margin:0 auto 8px;border-radius:8px}
header h1{margin:0;font-size:22px}header p{margin:4px 0 0;opacity:.9;font-size:13px}
.top{display:flex;justify-content:space-between;gap:8px;max-width:720px;margin:0 auto;padding:10px 16px 0;font-size:13px}.top a{color:var(--c);text-decoration:none;font-weight:600}
nav{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);overflow-x:auto;white-space:nowrap;padding:10px 12px;scrollbar-width:none}
nav a{display:inline-block;margin-right:6px;padding:6px 12px;border-radius:999px;background:var(--card);border:1px solid var(--line);color:var(--fg);text-decoration:none;font-size:13px}
main{max-width:720px;margin:0 auto;padding:4px 16px 40px}h2{font-size:18px;margin:22px 0 8px;color:var(--c)}
.item{display:flex;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px}
.item img{width:88px;height:88px;object-fit:cover;border-radius:10px;flex-shrink:0}.body{flex:1;min-width:0}
.row{display:flex;justify-content:space-between;gap:10px;align-items:baseline}h3{margin:0;font-size:16px}.price{font-weight:700;white-space:nowrap}
.desc{margin:4px 0 0;color:var(--mut);font-size:13px}.meta{margin:6px 0 0;font-size:12px;color:var(--mut);display:flex;gap:10px;flex-wrap:wrap}.al{color:#b45309}
.menus{display:flex;gap:6px;flex-wrap:wrap;max-width:720px;margin:10px auto 0;padding:0 16px}.menus a{font-size:13px;padding:4px 10px;border-radius:8px;border:1px solid var(--line);color:var(--fg);text-decoration:none}.menus a.on{background:var(--c);color:#fff;border-color:var(--c)}
footer{max-width:720px;margin:0 auto;padding:0 16px 32px;color:var(--mut);font-size:12px;text-align:center}
</style></head><body>
<header>${m.logo ? `<img src="${esc(m.logo)}" alt="">` : ''}<h1>${esc(m.title)}</h1><p>${esc(m.menuName)}${table ? ` · ${esc(t.table)} ${esc(table)}` : ''}</p></header>
<div class="top"><span></span>${m.english ? `<a href="${base}/${encodeURIComponent(m.menuId)}${q(lang === 'en' ? {} : { lang: 'en' })}">${esc(t.lang)}</a>` : ''}</div>
${m.menus.length > 1 ? `<div class="menus">${m.menus.map((x) => `<a class="${x.id === m.menuId ? 'on' : ''}" href="${base}/${encodeURIComponent(x.id)}${q(lang === 'en' ? { lang: 'en' } : {})}">${esc(x.name)}</a>`).join('')}</div>` : ''}
${m.categories.length > 1 ? `<nav>${m.categories.map((c, k) => `<a href="#c${k}">${esc(c.name)}</a>`).join('')}</nav>` : ''}
<main>${cats || `<p style="text-align:center;color:var(--mut);margin-top:40px">${esc(t.empty)}</p>`}</main>
<footer>${m.footer ? `<p>${esc(m.footer)}</p>` : ''}<p>${esc(t.note)}</p></footer>
</body></html>`;
}

export function notFoundPage(lang) {
  const t = T[lang] ?? T.tr;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.notFound)}</title></head>
<body style="font:16px system-ui;text-align:center;padding:60px 20px;color:#57534e">${esc(t.notFound)}</body></html>`;
}

export function mountQrMenu(app, wrap) {
  const page = wrap(async (req, res) => {
    const lang = req.query.lang === 'en' ? 'en' : 'tr';
    const table = typeof req.query.masa === 'string' ? req.query.masa.slice(0, 20) : '';
    const m = await menuData(req.params.token, req.params.menuId ?? '', lang);
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-cache');
    if (!m) return res.status(404).type('html').send(notFoundPage(lang));
    res.type('html').send(renderMenu(m, { token: req.params.token, lang, table }));
  });
  app.get('/qr/:token/img/:id', wrap(async (req, res) => {
    const img = await menuImage(req.params.token, req.params.id);
    if (!img) return res.status(404).end();
    sendImage(res, img, 'public, max-age=86400');
  }));
  app.get('/qr/:token', page);
  app.get('/qr/:token/:menuId', page);
}
