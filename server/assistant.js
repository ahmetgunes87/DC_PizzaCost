import { T, getPool, sql } from './db.js';
import { withBranchMins } from './branchStock.js';
import { httpError, loadAll } from './repo.js';
import { MODEL, getClient, mapAiError } from './ai.js';
import { branchId } from './branch.js';
import { affectedProducts, createEngine } from './costing.js';

/**
 * Yapay zeka asistanı: uygulama verisi üzerinde soru-cevap, senaryo, menü mühendisliği, haftalık içgörü.
 * Model veriye yalnızca aşağıdaki salt okunur araçlarla ulaşır (şube bazında). Hangi veri türünün
 * gönderileceği Ayarlar → Asistan gizliliği ile seçilir; kapalı türün araçları modele hiç verilmez.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toDate = (s, name = 'tarih') => {
  if (!DATE_RE.test(s ?? '')) throw new Error(`Geçersiz ${name}: ${s} (YYYY-AA-GG olmalı)`);
  return new Date(`${s}T00:00:00Z`);
};
const r2 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const r1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const br = (rq) => rq.input('br', sql.NVarChar(64), branchId());
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (iso, n) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const netOf = (price, s) => (s.priceIncludesVat ? price / (1 + (s.salesVatPct || 0) / 100) : price);
const lower = (s) => String(s ?? '').toLocaleLowerCase('tr');

export const PRIVACY_DEFAULT = { sales: true, prices: true, stock: true, weeklyReport: false };
export const privacyOf = (settings) => ({ ...PRIVACY_DEFAULT, ...(settings?.assistant ?? {}) });

// ---------------------------------------------------------------- yardımcılar
function menuIndex(data) {
  const m = new Map();
  for (const menu of data.menus) for (const c of menu.categories) for (const it of c.items) if (!m.has(it.productId)) m.set(it.productId, { category: c.name, price: it.price });
  return m;
}

async function salesBy(from, to) {
  const pool = await getPool();
  const r = await br(pool.request()).input('f', sql.Date, toDate(from, 'başlangıç')).input('t', sql.Date, toDate(to, 'bitiş')).query(`
    SELECT i.ProductId, MAX(i.ProductName) AS Name, SUM(i.Qty) AS Qty, SUM(i.Qty * ISNULL(i.UnitPrice, 0)) AS Revenue, SUM(i.Qty * ISNULL(i.UnitCost, 0)) AS Cost,
           SUM(ISNULL(i.Discount, 0)) AS Discount, SUM(ISNULL(i.CompQty, 0)) AS Comp
    FROM ${T('SalesOrders')} o JOIN ${T('SalesOrderItems')} i ON i.OrderId = o.Id
    WHERE o.BranchId=@br AND o.OrderDate BETWEEN @f AND @t GROUP BY i.ProductId`);
  return r.recordset.map((x) => ({ productId: x.ProductId, name: x.Name, qty: Number(x.Qty), revenue: Number(x.Revenue), cost: Number(x.Cost), discount: Number(x.Discount), comp: Number(x.Comp) }));
}

// ---------------------------------------------------------------- araçlar
const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const D = (d) => ({ type: 'string', description: `${d} (YYYY-AA-GG)` });

const TOOLS = [
  {
    name: 'context', needs: [],
    description: 'Bugünün tarihi, çalışılan şube, para birimi, hedef food cost ve uyarı eşiği, kategori hedefleri. Tarih aralığı hesaplamadan önce çağır.',
    input_schema: S({}),
    run: async (_i, c) => ({
      today: localToday(), branch: c.branchName, currency: c.data.settings.currency || '₺',
      targetFoodCostPct: c.data.settings.targetFoodCostPct, warningFoodCostPct: c.data.settings.warningFoodCostPct,
      categoryTargets: c.data.settings.categoryTargets ?? {}, pricesIncludeVat: !!c.data.settings.priceIncludesVat, salesVatPct: c.data.settings.salesVatPct,
    }),
  },
  {
    name: 'menu_items', needs: ['prices'],
    description: 'Menüdeki ürünler: kategori, satış fiyatı, güncel porsiyon maliyeti, food cost %. Fiyat/maliyet sorularında kullan. Kaynak ekran: #/urunler/<id>.',
    input_schema: S({ category: { type: 'string', description: 'İsteğe bağlı kategori adı (ör. Pizzalar)' } }),
    run: async ({ category }, c) => {
      const out = [];
      for (const menu of c.data.menus) for (const cat of menu.categories) {
        if (category && !lower(cat.name).includes(lower(category))) continue;
        for (const it of cat.items) {
          const p = c.engine.product(it.productId);
          if (!p || p.archived) continue;
          const cost = c.engine.productCost(p.id);
          const net = it.price ? netOf(it.price, c.data.settings) : null;
          out.push({ productId: p.id, name: p.name, menu: menu.name, category: cat.name, price: it.price, cost: r2(cost), foodCostPct: net ? r1((cost / net) * 100) : null, hiddenInMenu: !!it.hidden, link: `#/urunler/${p.id}` });
        }
      }
      return { count: out.length, items: out.slice(0, 120) };
    },
  },
  {
    name: 'sales_summary', needs: ['sales'],
    description: 'Dönem satışları: toplam ciro, satış anındaki maliyet, food cost %, indirim ve ikram; ürün veya kategori kırılımı (en çok satandan). Kaynak ekran: #/satis-girisi, #/.',
    input_schema: S({ from: D('Başlangıç'), to: D('Bitiş'), group_by: { type: 'string', enum: ['product', 'category'] }, limit: { type: 'integer', description: 'En çok kaç satır (varsayılan 25)' } }, ['from', 'to']),
    run: async ({ from, to, group_by = 'product', limit = 25 }, c) => {
      const rows = await salesBy(from, to);
      const idx = menuIndex(c.data);
      const total = rows.reduce((a, x) => ({ revenue: a.revenue + x.revenue, cost: a.cost + x.cost, qty: a.qty + x.qty, discount: a.discount + x.discount, comp: a.comp + x.comp }), { revenue: 0, cost: 0, qty: 0, discount: 0, comp: 0 });
      const groups = new Map();
      for (const x of rows) {
        const k = group_by === 'category' ? idx.get(x.productId)?.category ?? 'Menüde değil' : x.productId;
        const g = groups.get(k) ?? { key: k, name: group_by === 'category' ? k : x.name, qty: 0, revenue: 0, cost: 0, link: group_by === 'category' ? null : `#/urunler/${x.productId}` };
        g.qty += x.qty; g.revenue += x.revenue; g.cost += x.cost;
        groups.set(k, g);
      }
      const list = [...groups.values()].sort((a, b) => b.revenue - a.revenue).slice(0, Math.min(limit, 80))
        .map((g) => ({ ...g, revenue: r2(g.revenue), cost: r2(g.cost), foodCostPct: g.revenue ? r1((g.cost / g.revenue) * 100) : null, revenueSharePct: total.revenue ? r1((g.revenue / total.revenue) * 100) : null }));
      return { from, to, total: { ...total, revenue: r2(total.revenue), cost: r2(total.cost), foodCostPct: total.revenue ? r1((total.cost / total.revenue) * 100) : null }, rows: list, note: 'Maliyet, satış girildiği andaki reçete maliyetidir.' };
    },
  },
  {
    name: 'food_cost_change', needs: ['sales', 'prices'],
    description: 'İki dönem arasında food cost neden değişti: toplam etki, ürün bazında birim maliyet / fiyat değişimi ve satış karması (mix) etkisi, aradaki hammadde zamları. "Food cost neden arttı" sorularında kullan.',
    input_schema: S({ from1: D('Önceki dönem başı'), to1: D('Önceki dönem sonu'), from2: D('Sonraki dönem başı'), to2: D('Sonraki dönem sonu') }, ['from1', 'to1', 'from2', 'to2']),
    run: async ({ from1, to1, from2, to2 }, c) => {
      const [a, b] = await Promise.all([salesBy(from1, to1), salesBy(from2, to2)]);
      const sum = (l) => l.reduce((x, y) => ({ revenue: x.revenue + y.revenue, cost: x.cost + y.cost }), { revenue: 0, cost: 0 });
      const ta = sum(a), tb = sum(b);
      const fa = ta.revenue ? ta.cost / ta.revenue : null, fb = tb.revenue ? tb.cost / tb.revenue : null;
      const am = new Map(a.map((x) => [x.productId, x]));
      const prods = b.map((x) => {
        const p = am.get(x.productId);
        const uc1 = p && p.qty ? p.cost / p.qty : null, uc2 = x.qty ? x.cost / x.qty : null;
        const up1 = p && p.qty ? p.revenue / p.qty : null, up2 = x.qty ? x.revenue / x.qty : null;
        const share1 = p && ta.revenue ? p.revenue / ta.revenue : 0, share2 = tb.revenue ? x.revenue / tb.revenue : 0;
        const fc1 = p && p.revenue ? p.cost / p.revenue : null, fc2 = x.revenue ? x.cost / x.revenue : null;
        // food cost puanına katkı: (fc2 - fc1) × pay2 (maliyet/fiyat etkisi) + (pay2 - pay1) × (fc1 - genel fc1) (karma etkisi)
        const costEffect = fc1 !== null && fc2 !== null ? (fc2 - fc1) * share2 * 100 : null;
        const mixEffect = fc1 !== null && fa !== null ? (share2 - share1) * (fc1 - fa) * 100 : null;
        return { name: x.name, link: `#/urunler/${x.productId}`, qty1: p?.qty ?? 0, qty2: x.qty, unitCost1: r2(uc1), unitCost2: r2(uc2), unitPrice1: r2(up1), unitPrice2: r2(up2),
          foodCost1: r1(fc1 === null ? null : fc1 * 100), foodCost2: r1(fc2 === null ? null : fc2 * 100), revenueShare1: r1(share1 * 100), revenueShare2: r1(share2 * 100),
          costPriceEffectPts: r2(costEffect), mixEffectPts: r2(mixEffect) };
      }).sort((x, y) => Math.abs((y.costPriceEffectPts ?? 0) + (y.mixEffectPts ?? 0)) - Math.abs((x.costPriceEffectPts ?? 0) + (x.mixEffectPts ?? 0))).slice(0, 15);
      const priceChanges = (await TOOLS.find((t) => t.name === 'ingredient_price_changes').run({ from: from1, to: to2, limit: 10 }, c)).items;
      return { period1: { from: from1, to: to1, revenue: r2(ta.revenue), foodCostPct: r1(fa === null ? null : fa * 100) }, period2: { from: from2, to: to2, revenue: r2(tb.revenue), foodCostPct: r1(fb === null ? null : fb * 100) },
        changePts: fa !== null && fb !== null ? r2((fb - fa) * 100) : null, topProducts: prods, ingredientPriceChanges: priceChanges,
        note: 'costPriceEffectPts: ürünün kendi food cost değişiminin genel food cost\'a etkisi (puan); mixEffectPts: satış payı değişiminin etkisi.' };
    },
  },
  {
    name: 'ingredient_price_changes', needs: ['prices'],
    description: 'Dönemde fiyatı değişen hammaddeler (paket fiyatı, KDV hariç), değişim yüzdesi ve etkilediği ürün sayısı. Kaynak ekran: #/hammaddeler?id=<id>.',
    input_schema: S({ from: D('Başlangıç'), to: D('Bitiş'), limit: { type: 'integer' } }, ['from', 'to']),
    run: async ({ from, to, limit = 20 }, c) => {
      toDate(from); toDate(to);
      const out = [];
      for (const i of c.data.ingredients) {
        const h = [...(i.priceHistory ?? [])].sort((x, y) => x.date.localeCompare(y.date));
        const before = [...h].reverse().find((p) => p.date <= from) ?? h.find((p) => p.date > from && p.date <= to);
        const after = [...h].reverse().find((p) => p.date <= to);
        if (!before || !after || before === after || !before.price || before.price === after.price) continue;
        const pct = ((after.price - before.price) / before.price) * 100;
        out.push({ name: i.name, group: i.group, from: r2(before.price), to: r2(after.price), changePct: r1(pct), lastChange: after.date, affectedProducts: affectedProducts(c.data, new Set([i.id])).size, link: `#/hammaddeler?id=${i.id}` });
      }
      out.sort((x, y) => Math.abs(y.changePct) * (y.affectedProducts + 1) - Math.abs(x.changePct) * (x.affectedProducts + 1));
      return { from, to, count: out.length, items: out.slice(0, Math.min(limit, 50)) };
    },
  },
  {
    name: 'stock_losses', needs: ['stock'],
    description: 'Dönemde fire ve sayımda çıkan açıklanamayan kayıp: hammadde bazında ve ürün bazlı fire olarak ürün bazında, güncel birim maliyetle ₺. "En çok kayıp hangi üründe/hammaddede" sorularında kullan. Kaynak: #/varyans, #/stok.',
    input_schema: S({ from: D('Başlangıç'), to: D('Bitiş') }, ['from', 'to']),
    run: async ({ from, to }, c) => {
      const pool = await getPool();
      const r = await br(pool.request()).input('f', sql.Date, toDate(from)).input('t', sql.Date, toDate(to)).query(`
        SELECT IngredientId, ProductId, MoveType, SUM(Qty) AS Qty, COUNT(*) AS N FROM ${T('StockMovements')}
        WHERE BranchId=@br AND MoveDate BETWEEN @f AND @t AND MoveType IN ('waste','count') GROUP BY IngredientId, ProductId, MoveType`);
      const ing = new Map(), prod = new Map();
      for (const x of r.recordset) {
        const i = c.engine.ingredient(x.IngredientId);
        if (!i) continue;
        const value = -Number(x.Qty) * c.engine.ingredientUnitCost(i.id);
        const e = ing.get(i.id) ?? { name: i.name, waste: 0, unexplained: 0, link: `#/hammaddeler?id=${i.id}` };
        if (x.MoveType === 'waste') e.waste += value; else e.unexplained += value;
        ing.set(i.id, e);
        if (x.MoveType === 'waste' && x.ProductId) {
          const p = c.engine.product(x.ProductId);
          const pe = prod.get(x.ProductId) ?? { name: p?.name ?? '?', wasteValue: 0, link: `#/urunler/${x.ProductId}` };
          pe.wasteValue += value;
          prod.set(x.ProductId, pe);
        }
      }
      const list = [...ing.values()].map((e) => ({ ...e, waste: r2(e.waste), unexplained: r2(e.unexplained), total: r2(e.waste + e.unexplained) })).sort((a, b) => b.total - a.total);
      return {
        from, to, totalWaste: r2(list.reduce((a, x) => a + x.waste, 0)), totalUnexplained: r2(list.reduce((a, x) => a + x.unexplained, 0)),
        topIngredients: list.slice(0, 20), productWaste: [...prod.values()].map((x) => ({ ...x, wasteValue: r2(x.wasteValue) })).sort((a, b) => b.wasteValue - a.wasteValue).slice(0, 10),
        note: 'Açıklanamayan kayıp yalnızca sayım yapılan kalemlerde ölçülür (eksi = sayımda fazla çıktı).',
      };
    },
  },
  {
    name: 'simulate_price_change', needs: ['sales', 'prices'],
    description: 'Fiyat değişikliği senaryosu: kategori veya ürünlere % zam/indirim yapılırsa aylık (30 gün) ciro, kâr ve food cost ne olur. Satış adetleri son N günden alınır ve sabit varsayılır. Kaynak: #/simulasyon.',
    input_schema: S({ pct: { type: 'number', description: 'Değişim yüzdesi (zam +8, indirim -5)' }, category: { type: 'string' }, product_names: { type: 'array', items: { type: 'string' } }, days: { type: 'integer', description: 'Satış geçmişi gün sayısı (varsayılan 30)' } }, ['pct']),
    run: async ({ pct, category, product_names, days = 30 }, c) => {
      const d = Math.min(Math.max(days, 7), 180);
      const to = localToday(), from = addDays(to, -(d - 1));
      const sales = new Map((await salesBy(from, to)).map((x) => [x.productId, x]));
      const idx = menuIndex(c.data);
      const names = (product_names ?? []).map(lower);
      const scale = 30 / d;
      let base = { revenue: 0, cost: 0 }, next = { revenue: 0, cost: 0 };
      const affected = [];
      for (const [pid, l] of idx) {
        const p = c.engine.product(pid);
        if (!p || p.archived || !l.price) continue;
        const qty = (sales.get(pid)?.qty ?? 0) * scale;
        const cost = c.engine.productCost(pid) * qty;
        const net = netOf(l.price, c.data.settings) * qty;
        const hit = (category && lower(l.category).includes(lower(category))) || names.some((n) => lower(p.name).includes(n));
        base.revenue += net; base.cost += cost;
        const newNet = hit ? net * (1 + pct / 100) : net;
        next.revenue += newNet; next.cost += cost;
        if (hit) affected.push({ name: p.name, price: l.price, newPrice: r2(l.price * (1 + pct / 100)), monthlyQty: Math.round(qty), link: `#/urunler/${pid}` });
      }
      if (!affected.length) return { error: 'Eşleşen ürün yok. Kategori adını veya ürün adlarını menu_items ile kontrol et.' };
      const f = (x) => ({ netRevenue: r2(x.revenue), cost: r2(x.cost), grossProfit: r2(x.revenue - x.cost), foodCostPct: x.revenue ? r1((x.cost / x.revenue) * 100) : null });
      return { basedOnDays: d, assumption: 'Satış adetleri değişmez varsayıldı (fiyat esnekliği yok). Ciro KDV hariç.', current: f(base), scenario: f(next),
        monthlyProfitChange: r2((next.revenue - next.cost) - (base.revenue - base.cost)), affected: affected.slice(0, 40), affectedCount: affected.length };
    },
  },
  {
    name: 'menu_engineering', needs: ['sales', 'prices'],
    description: 'Menü mühendisliği (Kasavana-Smith): ürünleri satış adedi ve birim katkı payına göre Yıldız / Beygir / Bilmece / Zayıf olarak sınıflar. Hangi ürün çıkarılmalı, hangisine zam, hangisi öne çıkarılmalı sorularında kullan. Kaynak: #/menu-muhendisligi.',
    input_schema: S({ from: D('Başlangıç'), to: D('Bitiş') }, ['from', 'to']),
    run: async ({ from, to }, c) => {
      const sales = await salesBy(from, to);
      const idx = menuIndex(c.data);
      const rows = sales.filter((x) => x.qty > 0 && c.engine.product(x.productId) && idx.get(x.productId)?.price).map((x) => {
        const price = netOf(idx.get(x.productId).price, c.data.settings);
        const cost = c.engine.productCost(x.productId);
        return { name: x.name, category: idx.get(x.productId).category, qty: x.qty, contribution: price - cost, foodCostPct: price ? (cost / price) * 100 : null, link: `#/urunler/${x.productId}` };
      });
      const n = rows.length;
      if (!n) return { error: 'Bu dönemde satış yok' };
      const totalQty = rows.reduce((a, x) => a + x.qty, 0);
      const avgCm = rows.reduce((a, x) => a + x.contribution * x.qty, 0) / totalQty;
      const popT = (1 / n) * 0.7;
      const cls = (x) => { const hp = x.qty / totalQty >= popT, hc = x.contribution >= avgCm; return hp && hc ? 'Yıldız' : hp ? 'Beygir' : hc ? 'Bilmece' : 'Zayıf'; };
      const out = rows.map((x) => ({ ...x, class: cls(x), contribution: r2(x.contribution), foodCostPct: r1(x.foodCostPct), salesSharePct: r1((x.qty / totalQty) * 100) })).sort((a, b) => b.qty - a.qty);
      return { from, to, products: n, avgContribution: r2(avgCm), popularityThresholdPct: r1(popT * 100), items: out.slice(0, 60),
        advice: { Yıldız: 'koru, öne çıkar', Beygir: 'porsiyon/maliyet optimize et, küçük zam dene', Bilmece: 'görünürlüğü artır, personel önersin', Zayıf: 'yeniden tasarla veya çıkar' } };
    },
  },
  {
    name: 'low_stock', needs: ['stock'],
    description: 'Minimum stoğun altındaki ve eksiye düşmüş hammaddeler (bu şube). Kaynak: #/stok, #/siparis.',
    input_schema: S({}),
    run: async (_i, c) => {
      const pool = await getPool();
      const r = await br(pool.request()).query(`SELECT IngredientId, SUM(Qty) AS Qty FROM ${T('StockMovements')} WHERE BranchId=@br GROUP BY IngredientId`);
      const q = new Map(r.recordset.map((x) => [x.IngredientId, Number(x.Qty)]));
      const out = (await withBranchMins(c.data.ingredients)).filter((i) => (i.minStock > 0 && (q.get(i.id) ?? 0) < i.minStock) || (q.get(i.id) ?? 0) < 0)
        .map((i) => ({ name: i.name, unit: i.unit, qty: r2(q.get(i.id) ?? 0), minStock: i.minStock ?? null, link: `#/hammaddeler?id=${i.id}` }));
      return { count: out.length, items: out.slice(0, 40) };
    },
  },
];

const SYSTEM = (c, disabled) => `Sen bir restoran maliyet yönetimi uygulamasının asistanısın. Şube: ${c.branchName}. Bugün ${localToday()}.
Kurallar:
- Yalnızca araçlardan gelen gerçek rakamlarla yanıt ver; rakam uydurma. Veri yoksa veya yetersizse açıkça söyle ve neyin girilmesi gerektiğini belirt.
- Türkçe, kısa ve net yaz. Önce doğrudan cevap (1–2 cümle), sonra gerekirse madde işaretli ayrıntı. Tutarları "1.234 ₺", yüzdeleri "%12,5" biçiminde yaz.
- Kaynak ekranlara araç sonuçlarındaki link alanlarıyla markdown bağlantı ver: [Margarita](#/urunler/p1), [Varyans Raporu](#/varyans). Başka adres uydurma.
- "Geçen ay", "bu hafta" gibi ifadeler için önce context aracıyla bugünün tarihini al ve takvim aralığını kendin hesapla (ay = ayın 1'i ile son günü).
- Senaryolarda varsayımları (adetlerin değişmediği, KDV) belirt. Öneri verirken gerekçeyi rakamla göster.
- Kullanıcının verisini değiştiremezsin; değişiklik için ilgili ekranı öner.${disabled.length ? `\n- Gizlilik ayarı nedeniyle şu veri türleri sana kapalı: ${disabled.join(', ')}. Bu verileri gerektiren sorularda bunu söyle.` : ''}`;

const DATA_LABEL = { sales: 'satış verisi', prices: 'fiyat ve maliyet verisi', stock: 'stok ve kayıp verisi' };

function toolsFor(privacy) {
  return TOOLS.filter((t) => t.needs.every((n) => privacy[n] !== false));
}

/**
 * Soru-cevap. history: [{ role: 'user'|'assistant', content: string }] (yalnızca metin; son 12 mesaj)
 * Dönen: { answer, tools: [{name, input}], usage }
 */
export async function ask({ messages } = {}, user, { maxTurns = 8 } = {}) {
  const hist = (Array.isArray(messages) ? messages : []).filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!hist.length || hist[hist.length - 1].role !== 'user') throw httpError(400, 'Soru boş');
  // ilk mesaj kullanıcıdan olmalı
  while (hist.length && hist[0].role !== 'user') hist.shift();

  const data = await loadAll();
  const pool = await getPool();
  const b = (await pool.request().input('b', sql.NVarChar(64), branchId()).query(`SELECT Name FROM ${T('Branches')} WHERE Id=@b`)).recordset[0];
  const ctx = { data, engine: createEngine(data), branchName: b?.Name ?? 'Merkez', userName: user?.displayName ?? '' };
  const privacy = privacyOf(data.settings);
  const tools = toolsFor(privacy);
  const disabled = ['sales', 'prices', 'stock'].filter((k) => privacy[k] === false).map((k) => DATA_LABEL[k]);
  const byName = new Map(tools.map((t) => [t.name, t]));
  const msgs = [...hist];
  const used = [];
  const usage = { input: 0, output: 0 };
  const client = getClient('Asistan');
  let res;
  for (let turn = 0; turn < maxTurns; turn++) {
    try {
      res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        system: SYSTEM(ctx, disabled),
        tools: tools.map(({ name, description, input_schema }) => ({ name, description, input_schema })),
        messages: msgs,
      });
    } catch (e) { throw mapAiError(e, 'Soru işlenemedi'); }
    usage.input += res.usage?.input_tokens ?? 0;
    usage.output += res.usage?.output_tokens ?? 0;
    if (res.stop_reason === 'pause_turn') { msgs.push({ role: 'assistant', content: res.content }); continue; }
    if (res.stop_reason !== 'tool_use') break;
    msgs.push({ role: 'assistant', content: res.content });
    const results = [];
    for (const blk of res.content.filter((x) => x.type === 'tool_use')) {
      const t = byName.get(blk.name);
      let out;
      try {
        out = t ? await t.run(blk.input ?? {}, ctx) : { error: `Bilinmeyen araç: ${blk.name}` };
      } catch (e) { out = { error: e.message }; }
      used.push({ name: blk.name, input: blk.input });
      results.push({ type: 'tool_result', tool_use_id: blk.id, content: JSON.stringify(out).slice(0, 60000), ...(out?.error ? { is_error: true } : {}) });
    }
    msgs.push({ role: 'user', content: results });
  }
  if (res?.stop_reason === 'refusal') throw httpError(422, 'Asistan bu soruyu yanıtlamadı');
  const answer = (res?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim();
  if (!answer) throw httpError(502, res?.stop_reason === 'tool_use' ? 'Soru çok kapsamlı; daha dar bir soru deneyin' : 'Asistan yanıt üretemedi');
  return { answer, tools: used, usage, model: res.model };
}

// ---------------------------------------------------------------- haftalık içgörü
const WEEKLY_PROMPT = `Geçen haftanın (pazartesi–pazar) haftalık içgörü raporunu hazırla. Bir önceki haftayla karşılaştır.
Başlıklar: **Özet** (ciro, food cost, değişim), **Dikkat** (anomaliler: food cost artışı ve nedeni, zamlanan hammaddeler, fire/kayıp, düşük stok),
**Fırsatlar** (menü mühendisliğine göre zam/öne çıkarma/çıkarma önerileri, rakamlarla), **Bu hafta yapılacaklar** (en fazla 5 madde).
Veri yoksa ilgili başlıkta kısaca belirt.`;

export async function weeklyInsights(user) {
  const r = await ask({ messages: [{ role: 'user', content: WEEKLY_PROMPT }] }, user ?? { displayName: 'Otomatik rapor' }, { maxTurns: 12 });
  const pool = await getPool();
  const ins = await br(pool.request()).input('t', sql.NVarChar(sql.MAX), r.answer).input('by', sql.NVarChar(200), user?.displayName ?? 'Otomatik')
    .query(`INSERT INTO ${T('AssistantReports')} (BranchId, Text, CreatedBy) VALUES (@br, @t, @by);
      SELECT Id, At FROM ${T('AssistantReports')} WHERE Id = LAST_INSERT_ID()`);
  return { id: ins.recordset[0].Id, at: ins.recordset[0].At?.toISOString?.() ?? null, text: r.answer, usage: r.usage };
}

export async function listReports({ limit = 12 } = {}) {
  const pool = await getPool();
  const r = await br(pool.request()).input('l', sql.Int, Math.min(Math.max(Number(limit) || 12, 1), 52))
    .query(`SELECT Id, At, Text, CreatedBy FROM ${T('AssistantReports')} WHERE BranchId=@br ORDER BY At DESC, Id DESC LIMIT @l`);
  return r.recordset.map((x) => ({ id: x.Id, at: x.At?.toISOString?.() ?? null, text: x.Text, createdBy: x.CreatedBy ?? '' }));
}

/** Bu ISO haftasında (pazartesi başlangıç) rapor var mı */
export async function hasReportThisWeek() {
  const t = localToday();
  const dow = (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7;
  const monday = addDays(t, -dow);
  const pool = await getPool();
  const r = await br(pool.request()).input('m', sql.Date, new Date(`${monday}T00:00:00Z`))
    .query(`SELECT COUNT(*) AS n FROM ${T('AssistantReports')} WHERE BranchId=@br AND At >= @m`);
  return r.recordset[0].n > 0;
}

export const TOOL_NAMES = TOOLS.map((t) => ({ name: t.name, needs: t.needs }));

/** Test ve tanı için: aracı modelsiz çalıştırır (gizlilik ayarına uyar) */
export async function runTool(name, input = {}) {
  const data = await loadAll();
  const t = toolsFor(privacyOf(data.settings)).find((x) => x.name === name);
  if (!t) throw httpError(400, `Araç kapalı veya yok: ${name}`);
  return t.run(input, { data, engine: createEngine(data), branchName: 'Test', userName: 'Test' });
}
