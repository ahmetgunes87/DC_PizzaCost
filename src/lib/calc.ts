import type { AppData, Ingredient, MenuItem, Product, RecipeLine, Settings, SubRecipe } from '../types';

/**
 * Maliyet motoru. Excel'deki hesap mantığını birebir uygular:
 *  - Hammadde birim maliyeti = paket fiyatı × (1+KDV) × (1+fire) / paket miktarı
 *  - Satır maliyeti = miktar × birim maliyet / (verim/100)
 *  - Ara reçete birim maliyeti = Σ satır / çıkan miktar × ek katsayı
 *  - Ürün maliyeti = Σ satır / porsiyon
 *  - Tavsiye fiyat = maliyet × çarpan (varsayılan 3,3)
 *  - Kâr oranı = 1 − maliyet / net satış fiyatı
 */

export interface Overrides {
  /** ingredientId -> yeni KDV hariç paket fiyatı (simülasyon için) */
  ingredientPrice?: Record<string, number>;
}

export class CostEngine {
  private ingMap = new Map<string, Ingredient>();
  private subMap = new Map<string, SubRecipe>();
  private prodMap = new Map<string, Product>();
  private subCache = new Map<string, number>();
  private prodCache = new Map<string, number>();
  private visiting = new Set<string>();
  readonly cycles = new Set<string>();

  constructor(
    readonly data: Pick<AppData, 'ingredients' | 'subRecipes' | 'products' | 'settings'>,
    readonly overrides: Overrides = {},
  ) {
    data.ingredients.forEach((i) => this.ingMap.set(i.id, i));
    data.subRecipes.forEach((s) => this.subMap.set(s.id, s));
    data.products.forEach((p) => this.prodMap.set(p.id, p));
  }

  ingredient(id: string | undefined) {
    return id ? this.ingMap.get(id) : undefined;
  }
  sub(id: string | undefined) {
    return id ? this.subMap.get(id) : undefined;
  }
  product(id: string | undefined) {
    return id ? this.prodMap.get(id) : undefined;
  }

  /** KDV + fire dahil 1 birim (g/ml/adet) maliyeti */
  ingredientUnitCost(id: string): number {
    const ing = this.ingMap.get(id);
    if (!ing) return 0;
    const price = this.overrides.ingredientPrice?.[id] ?? ing.packagePrice;
    return grossPackagePrice({ ...ing, packagePrice: price }) / (ing.packageSize || 1);
  }

  subUnitCost(id: string): number {
    const cached = this.subCache.get(id);
    if (cached !== undefined) return cached;
    const s = this.subMap.get(id);
    if (!s) return 0;
    const key = 's:' + id;
    if (this.visiting.has(key)) {
      this.cycles.add(key);
      return 0;
    }
    this.visiting.add(key);
    const total = s.lines.reduce((a, l) => a + this.lineCost(l), 0);
    this.visiting.delete(key);
    const v = s.yieldQty ? (total / s.yieldQty) * (s.costFactor || 1) : 0;
    this.subCache.set(id, v);
    return v;
  }

  subTotalCost(id: string): number {
    const s = this.subMap.get(id);
    if (!s) return 0;
    return s.lines.reduce((a, l) => a + this.lineCost(l), 0);
  }

  productCost(id: string): number {
    const cached = this.prodCache.get(id);
    if (cached !== undefined) return cached;
    const p = this.prodMap.get(id);
    if (!p) return 0;
    const key = 'p:' + id;
    if (this.visiting.has(key)) {
      this.cycles.add(key);
      return 0;
    }
    this.visiting.add(key);
    const total = p.lines.reduce((a, l) => a + this.lineCost(l), 0);
    this.visiting.delete(key);
    const v = total / (p.portions || 1);
    this.prodCache.set(id, v);
    return v;
  }

  /** Satırın referans aldığı kaynağın birim maliyeti */
  lineUnitCost(l: RecipeLine): number {
    switch (l.type) {
      case 'ingredient':
        return l.refId ? this.ingredientUnitCost(l.refId) : 0;
      case 'sub':
        return l.refId ? this.subUnitCost(l.refId) : 0;
      case 'product':
        return l.refId ? this.productCost(l.refId) : 0;
      case 'fixed':
        return l.amount ?? 0;
    }
  }

  lineCost(l: RecipeLine): number {
    if (l.type === 'fixed') return l.amount ?? 0;
    const y = (l.yieldPct || 100) / 100;
    return (l.qty * this.lineUnitCost(l)) / y;
  }

  lineUnit(l: RecipeLine): string {
    if (l.type === 'ingredient') return this.ingredient(l.refId)?.unit ?? '';
    if (l.type === 'sub') return this.sub(l.refId)?.yieldUnit ?? '';
    if (l.type === 'product') return 'porsiyon';
    return '';
  }

  lineRefName(l: RecipeLine): string {
    if (l.type === 'ingredient') return this.ingredient(l.refId)?.name ?? '— silinmiş hammadde —';
    if (l.type === 'sub') return this.sub(l.refId)?.name ?? '— silinmiş ara reçete —';
    if (l.type === 'product') return this.product(l.refId)?.name ?? '— silinmiş ürün —';
    return l.label || 'Sabit maliyet';
  }
}

export function grossPackagePrice(ing: Pick<Ingredient, 'packagePrice' | 'vatPct' | 'wastePct'>) {
  return ing.packagePrice * (1 + (ing.vatPct || 0) / 100) * (1 + (ing.wastePct || 0) / 100);
}

// ------------------------------------------------------------ fiyatlandırma
export type Status = 'good' | 'warn' | 'bad' | 'loss' | 'none';

export interface PriceAnalysis {
  cost: number;
  price: number | null;
  netPrice: number | null;
  recommended: number;
  targetPrice: number;
  foodCostPct: number | null;
  marginPct: number | null;
  profit: number | null;
  status: Status;
  oldPrice: number | null;
  priceChangePct: number | null;
}

export function netOf(price: number, s: Settings) {
  return s.priceIncludesVat ? price / (1 + s.salesVatPct / 100) : price;
}

export function grossOf(net: number, s: Settings) {
  return s.priceIncludesVat ? net * (1 + s.salesVatPct / 100) : net;
}

export function roundUp(v: number, step: number) {
  if (!step || step <= 0) return v;
  return Math.ceil(v / step - 1e-9) * step;
}

export function statusOf(fc: number | null, s: Settings): Status {
  if (fc === null) return 'none';
  if (fc >= 100) return 'loss';
  if (fc > s.warningFoodCostPct) return 'bad';
  if (fc > s.targetFoodCostPct) return 'warn';
  return 'good';
}

export function analyze(
  cost: number,
  price: number | null | undefined,
  s: Settings,
  opts: { multiplier?: number; oldPrice?: number | null } = {},
): PriceAnalysis {
  const mult = opts.multiplier ?? s.recommendedMultiplier;
  const p = price && price > 0 ? price : null;
  const net = p !== null ? netOf(p, s) : null;
  const fc = net ? (cost / net) * 100 : null;
  const old = opts.oldPrice && opts.oldPrice > 0 ? opts.oldPrice : null;
  return {
    cost,
    price: p,
    netPrice: net,
    recommended: cost * mult,
    targetPrice: grossOf(cost / (s.targetFoodCostPct / 100), s),
    foodCostPct: fc,
    marginPct: fc !== null ? 100 - fc : null,
    profit: net !== null ? net - cost : null,
    status: statusOf(fc, s),
    oldPrice: old,
    priceChangePct: p !== null && old ? ((p - old) / old) * 100 : null,
  };
}

// ------------------------------------------------------- kullanım ilişkileri
export interface Usage {
  kind: 'sub' | 'product' | 'topping';
  id: string;
  name: string;
  qty: number;
}

export function usageIndex(data: AppData) {
  const map = new Map<string, Usage[]>(); // key "ingredient:i1" | "sub:s1" | "product:p1"
  const add = (l: RecipeLine, u: Omit<Usage, 'qty'>) => {
    if (!l.refId || l.type === 'fixed') return;
    const k = `${l.type}:${l.refId}`;
    const arr = map.get(k) ?? [];
    arr.push({ ...u, qty: l.qty });
    map.set(k, arr);
  };
  data.subRecipes.forEach((s) => s.lines.forEach((l) => add(l, { kind: 'sub', id: s.id, name: s.name })));
  data.products.forEach((p) => p.lines.forEach((l) => add(l, { kind: 'product', id: p.id, name: p.name })));
  data.toppings.forEach((t) => add(t.line, { kind: 'topping', id: t.id, name: t.name }));
  return map;
}

/** Bir hammaddeden (doğrudan veya ara reçete/ürün üzerinden) etkilenen tüm ürünler */
export function affectedProducts(data: AppData, ingredientIds: Set<string>): Set<string> {
  const affectedSubs = new Set<string>();
  let changed = true;
  const usesAffected = (l: RecipeLine) =>
    (l.type === 'ingredient' && l.refId && ingredientIds.has(l.refId)) ||
    (l.type === 'sub' && l.refId && affectedSubs.has(l.refId));
  while (changed) {
    changed = false;
    for (const s of data.subRecipes) {
      if (!affectedSubs.has(s.id) && s.lines.some(usesAffected)) {
        affectedSubs.add(s.id);
        changed = true;
      }
    }
  }
  const prods = new Set<string>();
  changed = true;
  while (changed) {
    changed = false;
    for (const p of data.products) {
      if (prods.has(p.id)) continue;
      if (p.lines.some((l) => usesAffected(l) || (l.type === 'product' && l.refId && prods.has(l.refId)))) {
        prods.add(p.id);
        changed = true;
      }
    }
  }
  return prods;
}

// ------------------------------------------------------------- menü özetleri
export interface MenuRow {
  categoryId: string;
  categoryName: string;
  item: MenuItem;
  product: Product | undefined;
  a: PriceAnalysis;
  /** Menüde görünmeme nedeni: pasif ürün veya menüde gizli */
  hidden: 'inactive' | 'hidden' | null;
}

export function hiddenReason(p: Product | undefined, item?: MenuItem): MenuRow['hidden'] {
  if (!p) return null;
  if (p.archived) return 'inactive';
  if (item?.hidden) return 'hidden';
  return null;
}

/**
 * Menüdeki ürün satırları ve fiyat analizleri.
 * Varsayılan olarak pasif ve menüde gizli ürünler dahil edilmez (ortalamalar, analizler, simülasyon).
 */
/** Kategoriye özel tavsiye fiyat çarpanı; tanımlı değilse genel çarpan */
export function multiplierFor(s: Settings, categoryName: string | null | undefined): number {
  const m = categoryName ? s.categoryMultipliers?.[categoryName] : undefined;
  return typeof m === 'number' && m > 0 ? m : s.recommendedMultiplier;
}

/** Kategori hedefi varsa: hedef ve uyarı eşiği aynı farkla kayar; kategori çarpanı varsa tavsiye fiyatı onunla hesaplanır */
export function categorySettings(s: Settings, categoryName: string): Settings {
  const ct = s.categoryTargets?.[categoryName];
  const mult = multiplierFor(s, categoryName);
  if (typeof ct !== 'number' && mult === s.recommendedMultiplier) return s;
  return {
    ...s,
    recommendedMultiplier: mult,
    ...(typeof ct === 'number' ? { targetFoodCostPct: ct, warningFoodCostPct: ct + (s.warningFoodCostPct - s.targetFoodCostPct) } : {}),
  };
}

export function menuRows(data: AppData, engine: CostEngine, menuId: string, opts: { includeHidden?: boolean } = {}): MenuRow[] {
  const menu = data.menus.find((m) => m.id === menuId);
  if (!menu) return [];
  const rows: MenuRow[] = [];
  const s = data.settings;
  for (const c of menu.categories) {
    const cs = categorySettings(s, c.name);
    for (const it of c.items) {
      const product = engine.product(it.productId);
      const hidden = hiddenReason(product, it);
      if (hidden && !opts.includeHidden) continue;
      const cost = product ? engine.productCost(product.id) : 0;
      rows.push({
        categoryId: c.id,
        categoryName: c.name,
        item: it,
        product,
        a: analyze(cost, it.price, cs, { oldPrice: it.oldPrice }),
        hidden,
      });
    }
  }
  return rows;
}

export function avg(nums: (number | null | undefined)[]) {
  const v = nums.filter((n): n is number => typeof n === 'number' && isFinite(n));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Ürün hangi menülerde, hangi fiyatla satılıyor */
export function productListings(data: AppData, productId: string) {
  const out: { menuId: string; menuName: string; categoryId: string; categoryName: string; item: MenuItem }[] = [];
  for (const m of data.menus)
    for (const c of m.categories)
      for (const it of c.items)
        if (it.productId === productId)
          out.push({ menuId: m.id, menuName: m.name, categoryId: c.id, categoryName: c.name, item: it });
  return out;
}
