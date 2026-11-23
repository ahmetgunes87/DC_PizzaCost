/**
 * Sunucu tarafı maliyet hesabı (alarmlar için). İstemcideki src/lib/calc.ts CostEngine'in sade kopyasıdır;
 * src/lib/costing.test.ts ikisinin aynı sonucu verdiğini başlangıç verisi üzerinde doğrular.
 */

export function grossPackagePrice(ing) {
  return ing.packagePrice * (1 + (ing.vatPct || 0) / 100) * (1 + (ing.wastePct || 0) / 100);
}

export function createEngine(data) {
  const ing = new Map(data.ingredients.map((i) => [i.id, i]));
  const sub = new Map(data.subRecipes.map((s) => [s.id, s]));
  const prod = new Map(data.products.map((p) => [p.id, p]));
  const subCache = new Map();
  const prodCache = new Map();
  const visiting = new Set();

  const ingredientUnitCost = (id) => {
    const i = ing.get(id);
    return i ? grossPackagePrice(i) / (i.packageSize || 1) : 0;
  };
  const lineCost = (l) => {
    if (l.type === 'fixed') return l.amount ?? 0;
    const unit = l.type === 'ingredient' ? (l.refId ? ingredientUnitCost(l.refId) : 0)
      : l.type === 'sub' ? (l.refId ? subUnitCost(l.refId) : 0)
      : l.type === 'product' ? (l.refId ? productCost(l.refId) : 0) : 0;
    return (l.qty * unit) / ((l.yieldPct || 100) / 100);
  };
  function subUnitCost(id) {
    if (subCache.has(id)) return subCache.get(id);
    const s = sub.get(id);
    if (!s || visiting.has('s:' + id)) return 0;
    visiting.add('s:' + id);
    const total = s.lines.reduce((a, l) => a + lineCost(l), 0);
    visiting.delete('s:' + id);
    const v = s.yieldQty ? (total / s.yieldQty) * (s.costFactor || 1) : 0;
    subCache.set(id, v);
    return v;
  }
  function productCost(id) {
    if (prodCache.has(id)) return prodCache.get(id);
    const p = prod.get(id);
    if (!p || visiting.has('p:' + id)) return 0;
    visiting.add('p:' + id);
    const total = p.lines.reduce((a, l) => a + lineCost(l), 0);
    visiting.delete('p:' + id);
    const v = total / (p.portions || 1);
    prodCache.set(id, v);
    return v;
  }
  return { ingredientUnitCost, subUnitCost, productCost, product: (id) => prod.get(id), ingredient: (id) => ing.get(id) };
}

const netOf = (price, s) => (s.priceIncludesVat ? price / (1 + (s.salesVatPct || 0) / 100) : price);

/** Menüdeki her aktif ürün için (ilk listelendiği fiyatla) maliyet ve food cost % */
export function productFoodCosts(data) {
  const e = createEngine(data);
  const s = data.settings ?? {};
  const seen = new Map();
  for (const m of data.menus ?? []) for (const c of m.categories) for (const it of c.items) {
    if (seen.has(it.productId)) continue;
    const p = e.product(it.productId);
    if (!p || p.archived) continue;
    const cost = e.productCost(p.id);
    const net = it.price && it.price > 0 ? netOf(it.price, s) : null;
    // kategori hedefi varsa uyarı eşiği kategori hedefi + (genel uyarı − genel hedef)
    const catT = s.categoryTargets?.[c.name];
    const warn = typeof catT === 'number' ? catT + (Number(s.warningFoodCostPct ?? 35) - Number(s.targetFoodCostPct ?? 30)) : null;
    seen.set(p.id, { productId: p.id, name: p.name, cost, price: it.price ?? null, foodCostPct: net ? (cost / net) * 100 : null, warn });
  }
  return seen;
}

/** Verilen hammaddeleri (doğrudan veya ara reçete/ürün üzerinden) kullanan ürünler */
export function affectedProducts(data, ingredientIds) {
  const subs = new Set();
  const uses = (l) => (l.type === 'ingredient' && ingredientIds.has(l.refId)) || (l.type === 'sub' && subs.has(l.refId));
  for (let changed = true; changed;) {
    changed = false;
    for (const s of data.subRecipes) if (!subs.has(s.id) && s.lines.some(uses)) { subs.add(s.id); changed = true; }
  }
  const prods = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const p of data.products) {
      if (!prods.has(p.id) && p.lines.some((l) => uses(l) || (l.type === 'product' && prods.has(l.refId)))) { prods.add(p.id); changed = true; }
    }
  }
  return prods;
}
