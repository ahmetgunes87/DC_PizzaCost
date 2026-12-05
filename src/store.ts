import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { useMemo } from 'react';
import type {
  AppData, Ingredient, Menu, MenuItem, Product, RecipeLine, Scenario, Settings, SubRecipe, Supplier,
  SupplierItem, Topping,
} from './types';
import { CostEngine } from './lib/calc';
import { today, uid } from './lib/format';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export const DEFAULT_SETTINGS: Settings = {
  recommendedMultiplier: 3.3, toppingMultiplier: 3, targetFoodCostPct: 30, warningFoodCostPct: 35, currency: '₺',
  defaultVatPct: 8, salesVatPct: 10, priceIncludesVat: false, roundTo: 10, businessName: 'Restoran',
  orderCoverDays: 7, orderAvgDays: 14, orderSafetyDays: 2, defaultLeadDays: 1,
  alertPriceIncreasePct: 10, alertFoodCost: true, alertLowStock: true, alertVariancePct: 10,
};

/** Sunucudan veri gelene kadarki boş durum */
export const EMPTY_DATA: AppData = {
  version: 1, meta: { source: '', importedAt: '' }, settings: DEFAULT_SETTINGS, ingredients: [], subRecipes: [], products: [],
  menus: [], toppings: [], suppliers: [], supplierItems: [], sales: {}, importIssues: [], scenarios: [],
};

interface Actions {
  // genel
  /** Tüm veriyi yerel durumda değiştirir (sunucudan yükleme). Senkronizasyonu tetiklemez; bkz. lib/sync.ts */
  hydrate: (d: AppData) => void;
  updateSettings: (p: Partial<Settings>) => void;
  // hammadde
  addIngredient: (p?: Partial<Ingredient>) => string;
  updateIngredient: (id: string, p: Partial<Ingredient>) => void;
  setIngredientPrice: (id: string, price: number, note?: string, date?: string) => void;
  deleteIngredient: (id: string) => void;
  // ara reçete
  addSubRecipe: (p?: Partial<SubRecipe>) => string;
  updateSubRecipe: (id: string, p: Partial<SubRecipe>) => void;
  deleteSubRecipe: (id: string) => void;
  duplicateSubRecipe: (id: string) => string;
  // ürün
  addProduct: (p?: Partial<Product>) => string;
  updateProduct: (id: string, p: Partial<Product>) => void;
  deleteProduct: (id: string) => void;
  /** Birden çok ürünün aktif/pasif ve menüde göster bayraklarını değiştirir */
  setProductFlags: (ids: string[], p: Pick<Product, 'archived'>) => void;
  /** Ürünleri yalnızca bu menüde gizler / gösterir (diğer menüler ve şubeler etkilenmez) */
  setMenuItemsHidden: (menuId: string, productIds: string[], hidden: boolean) => void;
  duplicateProduct: (id: string) => string;
  // satırlar (ürün, ara reçete)
  setLines: (owner: { kind: 'product' | 'sub'; id: string }, lines: RecipeLine[]) => void;
  // menü
  addMenu: (name: string, copyFrom?: string) => string;
  renameMenu: (id: string, name: string) => void;
  deleteMenu: (id: string) => void;
  addCategory: (menuId: string, name: string) => void;
  renameCategory: (menuId: string, catId: string, name: string) => void;
  deleteCategory: (menuId: string, catId: string) => void;
  moveCategory: (menuId: string, catId: string, dir: -1 | 1) => void;
  addMenuItem: (menuId: string, catId: string, productId: string, price?: number | null) => void;
  updateMenuItem: (menuId: string, catId: string, productId: string, p: Partial<MenuItem>) => void;
  removeMenuItem: (menuId: string, catId: string, productId: string) => void;
  moveMenuItem: (menuId: string, fromCat: string, productId: string, toCat: string) => void;
  bulkSetPrices: (menuId: string, prices: { productId: string; price: number; keepOld: boolean }[]) => void;
  // topping
  addTopping: (t?: Partial<Topping>) => string;
  updateTopping: (id: string, p: Partial<Topping>) => void;
  deleteTopping: (id: string) => void;
  // tedarikçi
  addSupplier: (name: string) => void;
  updateSupplier: (id: string, p: Partial<Supplier>) => void;
  deleteSupplier: (id: string) => void;
  addSupplierItem: (p?: Partial<SupplierItem>) => void;
  updateSupplierItem: (id: string, p: Partial<SupplierItem>) => void;
  deleteSupplierItem: (id: string) => void;
  // satış
  setSales: (menuId: string, productId: string, qty: number) => void;
  // senaryolar
  saveScenario: (s: Omit<Scenario, 'id' | 'createdAt'>) => void;
  deleteScenario: (id: string) => void;
  applyScenario: (changes: { ingredientId: string; pct: number }[], note: string) => void;
  dismissIssue: (index: number) => void;
}

export type Store = AppData & Actions;

function findMenu(s: AppData, menuId: string): Menu | undefined {
  return s.menus.find((m) => m.id === menuId);
}

function pushPrice(ing: Ingredient, price: number, note?: string, date = today()) {
  const last = ing.priceHistory[ing.priceHistory.length - 1];
  if (last && last.date === date) {
    last.price = price;
    if (note) last.note = note;
  } else ing.priceHistory.push({ date, price, ...(note ? { note } : {}) });
  ing.packagePrice = price;
  ing.updatedAt = date;
}

export const useStore = create<Store>()(
    immer((set, get) => ({
      ...clone(EMPTY_DATA),

      hydrate: (d) => set(() => ({
        ...clone(EMPTY_DATA), ...clone(d), settings: { ...DEFAULT_SETTINGS, ...(d.settings ?? {}) }, scenarios: d.scenarios ?? [],
      })),
      updateSettings: (p) => set((s) => void Object.assign(s.settings, p)),

      addIngredient: (p = {}) => {
        const id = uid('i');
        set((s) => {
          s.ingredients.push({
            id, name: 'Yeni Hammadde', group: 'Diğer', unit: 'g', packageSize: 1000, packagePrice: 0,
            vatPct: s.settings.defaultVatPct, wastePct: 0, supplier: '', notes: '', updatedAt: today(),
            priceHistory: [], ...p,
          });
          const ing = s.ingredients[s.ingredients.length - 1];
          if (!ing.priceHistory.length) ing.priceHistory.push({ date: today(), price: ing.packagePrice });
        });
        return id;
      },
      updateIngredient: (id, p) =>
        set((s) => {
          const ing = s.ingredients.find((i) => i.id === id);
          if (!ing) return;
          const { packagePrice, ...rest } = p;
          Object.assign(ing, rest);
          if (packagePrice !== undefined && packagePrice !== ing.packagePrice) pushPrice(ing, packagePrice);
        }),
      setIngredientPrice: (id, price, note, date) =>
        set((s) => {
          const ing = s.ingredients.find((i) => i.id === id);
          if (ing) pushPrice(ing, price, note, date);
        }),
      deleteIngredient: (id) => set((s) => void (s.ingredients = s.ingredients.filter((i) => i.id !== id))),

      addSubRecipe: (p = {}) => {
        const id = uid('s');
        set((s) => {
          s.subRecipes.push({ id, name: 'Yeni Ara Reçete', yieldQty: 1000, yieldUnit: 'g', costFactor: 1, lines: [], notes: '', ...p });
        });
        return id;
      },
      updateSubRecipe: (id, p) =>
        set((s) => {
          const x = s.subRecipes.find((i) => i.id === id);
          if (x) Object.assign(x, p);
        }),
      deleteSubRecipe: (id) => set((s) => void (s.subRecipes = s.subRecipes.filter((i) => i.id !== id))),
      duplicateSubRecipe: (id) => {
        const src = get().subRecipes.find((x) => x.id === id);
        const nid = uid('s');
        if (src)
          set((s) => {
            s.subRecipes.push({ ...clone(src), id: nid, name: src.name + ' (kopya)', lines: src.lines.map((l) => ({ ...l, id: uid('l') })) });
          });
        return nid;
      },

      addProduct: (p = {}) => {
        const id = uid('p');
        set((s) => void s.products.push({ id, name: 'Yeni Ürün', lines: [], portions: 1, notes: '', ...p }));
        return id;
      },
      updateProduct: (id, p) =>
        set((s) => {
          const x = s.products.find((i) => i.id === id);
          if (x) Object.assign(x, p);
        }),
      setProductFlags: (ids, p) =>
        set((s) => {
          const set_ = new Set(ids);
          s.products.forEach((x) => {
            if (!set_.has(x.id)) return;
            if (p.archived !== undefined) { if (p.archived) x.archived = true; else delete x.archived; }
          });
        }),
      setMenuItemsHidden: (menuId, productIds, hidden) =>
        set((s) => {
          const ids = new Set(productIds);
          findMenu(s, menuId)?.categories.forEach((c) => c.items.forEach((it) => {
            if (!ids.has(it.productId)) return;
            if (hidden) it.hidden = true; else delete it.hidden;
          }));
        }),
      deleteProduct: (id) =>
        set((s) => {
          s.products = s.products.filter((i) => i.id !== id);
          s.menus.forEach((m) => m.categories.forEach((c) => (c.items = c.items.filter((it) => it.productId !== id))));
        }),
      duplicateProduct: (id) => {
        const src = get().products.find((x) => x.id === id);
        const nid = uid('p');
        if (src)
          set((s) => {
            s.products.push({ ...clone(src), id: nid, name: src.name + ' (kopya)', lines: src.lines.map((l) => ({ ...l, id: uid('l') })) });
          });
        return nid;
      },

      setLines: (owner, lines) =>
        set((s) => {
          const list = owner.kind === 'product' ? s.products : s.subRecipes;
          const x = list.find((i) => i.id === owner.id);
          if (x) x.lines = lines;
        }),

      addMenu: (name, copyFrom) => {
        const id = uid('m');
        set((s) => {
          const src = copyFrom ? s.menus.find((m) => m.id === copyFrom) : undefined;
          s.menus.push({
            id, name,
            categories: src ? clone(src.categories).map((c) => ({ ...c, id: uid('c') })) : [{ id: uid('c'), name: 'Genel', items: [] }],
          });
        });
        return id;
      },
      renameMenu: (id, name) => set((s) => { const m = findMenu(s, id); if (m) m.name = name; }),
      deleteMenu: (id) => set((s) => void (s.menus = s.menus.filter((m) => m.id !== id))),
      addCategory: (menuId, name) => set((s) => void findMenu(s, menuId)?.categories.push({ id: uid('c'), name, items: [] })),
      renameCategory: (menuId, catId, name) =>
        set((s) => {
          const c = findMenu(s, menuId)?.categories.find((x) => x.id === catId);
          if (!c || c.name === name) return;
          const prev = c.name;
          c.name = name;
          // kategori kuralları (çarpan, food cost hedefi) ada bağlı: yeni ada taşınır; eski adı kullanan kategori kalmadıysa eskisi silinir
          const stillUsed = s.menus.some((m) => m.categories.some((x) => x.name === prev));
          for (const key of ['categoryMultipliers', 'categoryTargets'] as const) {
            const map = s.settings[key];
            if (!map || !(prev in map)) continue;
            if (!(name in map)) map[name] = map[prev];
            if (!stillUsed) delete map[prev];
          }
        }),
      deleteCategory: (menuId, catId) =>
        set((s) => {
          const m = findMenu(s, menuId);
          if (m) m.categories = m.categories.filter((c) => c.id !== catId);
        }),
      moveCategory: (menuId, catId, dir) =>
        set((s) => {
          const m = findMenu(s, menuId);
          if (!m) return;
          const i = m.categories.findIndex((c) => c.id === catId);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= m.categories.length) return;
          [m.categories[i], m.categories[j]] = [m.categories[j], m.categories[i]];
        }),
      addMenuItem: (menuId, catId, productId, price = null) =>
        set((s) => {
          const c = findMenu(s, menuId)?.categories.find((x) => x.id === catId);
          if (c && !c.items.some((i) => i.productId === productId)) c.items.push({ productId, price, oldPrice: null });
        }),
      updateMenuItem: (menuId, catId, productId, p) =>
        set((s) => {
          const it = findMenu(s, menuId)?.categories.find((x) => x.id === catId)?.items.find((i) => i.productId === productId);
          if (it) Object.assign(it, p);
        }),
      removeMenuItem: (menuId, catId, productId) =>
        set((s) => {
          const c = findMenu(s, menuId)?.categories.find((x) => x.id === catId);
          if (c) c.items = c.items.filter((i) => i.productId !== productId);
        }),
      moveMenuItem: (menuId, fromCat, productId, toCat) =>
        set((s) => {
          const m = findMenu(s, menuId);
          const a = m?.categories.find((c) => c.id === fromCat);
          const b = m?.categories.find((c) => c.id === toCat);
          if (!a || !b || a === b) return;
          const it = a.items.find((i) => i.productId === productId);
          if (!it) return;
          a.items = a.items.filter((i) => i.productId !== productId);
          b.items.push(it);
        }),
      bulkSetPrices: (menuId, prices) =>
        set((s) => {
          const m = findMenu(s, menuId);
          if (!m) return;
          const map = new Map(prices.map((p) => [p.productId, p]));
          m.categories.forEach((c) =>
            c.items.forEach((it) => {
              const p = map.get(it.productId);
              if (!p) return;
              if (p.keepOld && it.price && it.price !== p.price) it.oldPrice = it.price;
              it.price = p.price;
            }),
          );
        }),

      addTopping: (t = {}) => {
        const id = uid('t');
        set((s) => void s.toppings.push({ id, name: 'Yeni Topping', price: null, line: { id: uid('l'), type: 'ingredient', label: '', qty: 0, yieldPct: 100 }, ...t }));
        return id;
      },
      updateTopping: (id, p) => set((s) => { const t = s.toppings.find((x) => x.id === id); if (t) Object.assign(t, p); }),
      deleteTopping: (id) => set((s) => void (s.toppings = s.toppings.filter((t) => t.id !== id))),

      addSupplier: (name) => set((s) => void s.suppliers.push({ id: uid('sup'), name })),
      updateSupplier: (id, p) => set((s) => { const x = s.suppliers.find((i) => i.id === id); if (x) Object.assign(x, p); }),
      deleteSupplier: (id) =>
        set((s) => {
          s.suppliers = s.suppliers.filter((x) => x.id !== id);
          s.supplierItems.forEach((it) => delete it.prices[id]);
        }),
      addSupplierItem: (p = {}) => set((s) => void s.supplierItems.unshift({ id: uid('si'), name: 'Yeni ürün', ingredientId: null, prices: {}, date: today(), ...p })),
      updateSupplierItem: (id, p) => set((s) => { const x = s.supplierItems.find((i) => i.id === id); if (x) Object.assign(x, p); }),
      deleteSupplierItem: (id) => set((s) => void (s.supplierItems = s.supplierItems.filter((x) => x.id !== id))),

      setSales: (menuId, productId, qty) =>
        set((s) => {
          s.sales[menuId] = s.sales[menuId] ?? {};
          if (qty > 0) s.sales[menuId][productId] = qty;
          else delete s.sales[menuId][productId];
        }),

      saveScenario: (sc) => set((s) => void (s.scenarios = [...(s.scenarios ?? []), { ...sc, id: uid('sc'), createdAt: today() }])),
      deleteScenario: (id) => set((s) => void (s.scenarios = (s.scenarios ?? []).filter((x) => x.id !== id))),
      applyScenario: (changes, note) =>
        set((s) => {
          for (const c of changes) {
            const ing = s.ingredients.find((i) => i.id === c.ingredientId);
            if (ing) pushPrice(ing, Math.round(ing.packagePrice * (1 + c.pct / 100) * 100) / 100, note);
          }
        }),
      dismissIssue: (index) => set((s) => void s.importIssues.splice(index, 1)),
    })),
);

/** Güncel verilerden hesap motoru (veri değişince yeniden oluşturulur) */
export function useEngine() {
  const ingredients = useStore((s) => s.ingredients);
  const subRecipes = useStore((s) => s.subRecipes);
  const products = useStore((s) => s.products);
  const settings = useStore((s) => s.settings);
  return useMemo(() => new CostEngine({ ingredients, subRecipes, products, settings }), [ingredients, subRecipes, products, settings]);
}

export function getData(): AppData {
  const s = useStore.getState();
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) if (typeof v !== 'function') out[k] = v;
  return out as unknown as AppData;
}

export function useData(): AppData {
  const s = useStore();
  return s;
}
