import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { T, getPool, insertMany, sql, withTx } from './db.js';
import { TABLE_ORDER } from './schema.js';
import { importStock } from './stock.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SEED_PATH = path.join(here, '..', 'src', 'data', 'seed.json');
export const readSeed = () => JSON.parse(readFileSync(SEED_PATH, 'utf-8'));

const DEC = sql.Decimal(19, 6);
const DEC4 = sql.Decimal(19, 4);
const ID = sql.NVarChar(64);

const num = (v) => (v === null || v === undefined ? null : Number(v));
const isoDate = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ?? '');
const toDate = (s) => (s ? new Date(`${s}T00:00:00Z`) : null);
const str = (v, max) => (v === null || v === undefined ? null : String(v).slice(0, max));

// ------------------------------------------------------------------- okuma
export async function loadAll() {
  const pool = await getPool();
  const q = async (s) => (await pool.request().query(s)).recordset;
  const [settingsRows, ings, prices, subs, prods, lines, menus, cats, items, tops, sups, sItems, sPrices, sales, scen, issues] = await Promise.all([
    q(`SELECT [Key], [Value] FROM ${T('Settings')}`),
    q(`SELECT * FROM ${T('Ingredients')} ORDER BY Name`),
    q(`SELECT IngredientId, PriceDate, Price, Note FROM ${T('IngredientPrices')} ORDER BY IngredientId, PriceDate, RowId`),
    q(`SELECT * FROM ${T('SubRecipes')} ORDER BY Name`),
    q(`SELECT * FROM ${T('Products')} ORDER BY Name`),
    q(`SELECT * FROM ${T('RecipeLines')} ORDER BY OwnerType, OwnerId, SortOrder`),
    q(`SELECT * FROM ${T('Menus')} ORDER BY SortOrder, Name`),
    q(`SELECT * FROM ${T('MenuCategories')} ORDER BY MenuId, SortOrder`),
    q(`SELECT * FROM ${T('MenuItems')} ORDER BY CategoryId, SortOrder`),
    q(`SELECT * FROM ${T('Toppings')} ORDER BY SortOrder`),
    q(`SELECT * FROM ${T('Suppliers')} ORDER BY SortOrder`),
    q(`SELECT * FROM ${T('SupplierItems')} ORDER BY SortOrder`),
    q(`SELECT * FROM ${T('SupplierPrices')}`),
    q(`SELECT * FROM ${T('Sales')}`),
    q(`SELECT * FROM ${T('Scenarios')} ORDER BY CreatedAt, Name`),
    q(`SELECT * FROM ${T('ImportIssues')} ORDER BY SortOrder`),
  ]);

  const kv = Object.fromEntries(settingsRows.map((r) => [r.Key, JSON.parse(r.Value)]));
  const group = (rows, key) => {
    const m = new Map();
    for (const r of rows) {
      const k = key(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  const priceMap = group(prices, (r) => r.IngredientId);
  const lineMap = group(lines, (r) => `${r.OwnerType}:${r.OwnerId}`);
  const catMap = group(cats, (r) => r.MenuId);
  const itemMap = group(items, (r) => r.CategoryId);
  const spMap = group(sPrices, (r) => r.SupplierItemId);
  const toLine = (r) => ({
    id: r.LineId, type: r.LineType, ...(r.RefId ? { refId: r.RefId } : {}), label: r.Label ?? '',
    qty: num(r.Qty), yieldPct: num(r.YieldPct), ...(r.Amount !== null ? { amount: num(r.Amount) } : {}),
  });
  const linesOf = (type, id) => (lineMap.get(`${type}:${id}`) ?? []).map(toLine);

  const salesOut = {};
  for (const s of sales) (salesOut[s.MenuId] ??= {})[s.ProductId] = s.Qty;

  // eski sürüm bayrağı (geçiş tamamlanmadıysa): ürün tüm menülerinde gizli sayılır
  const legacyHidden = new Set(prods.filter((r) => r.HideInMenu).map((r) => r.Id));
  return {
    version: 1,
    meta: kv.meta ?? { source: '', importedAt: '' },
    settings: kv.settings ?? {},
    ingredients: ings.map((r) => ({
      id: r.Id, name: r.Name, group: r.GroupName, unit: r.Unit, packageSize: num(r.PackageSize), packagePrice: num(r.PackagePrice),
      vatPct: num(r.VatPct), wastePct: num(r.WastePct), supplier: r.Supplier ?? '', notes: r.Notes ?? '', updatedAt: isoDate(r.UpdatedAt),
      allergens: parseJson(r.Allergens), nutrition: parseJson(r.Nutrition), ...(r.Barcodes ? { barcodes: parseJson(r.Barcodes) ?? [] } : {}),
      priceHistory: (priceMap.get(r.Id) ?? []).map((p) => ({ date: isoDate(p.PriceDate), price: num(p.Price), ...(p.Note ? { note: p.Note } : {}) })),
    })),
    subRecipes: subs.map((r) => ({
      id: r.Id, name: r.Name, yieldQty: num(r.YieldQty), yieldUnit: r.YieldUnit, costFactor: num(r.CostFactor), notes: r.Notes ?? '', lines: linesOf('sub', r.Id),
      ...(r.ImageUrl ? { imageUrl: r.ImageUrl } : {}), ...(r.Card ? { card: parseJson(r.Card) } : {}), ...(r.StockTracked ? { stockTracked: true } : {}),
    })),
    products: prods.map((r) => ({
      id: r.Id, name: r.Name, portions: num(r.Portions), notes: r.Notes ?? '', lines: linesOf('product', r.Id),
      ...(r.ImageUrl ? { imageUrl: r.ImageUrl } : {}), ...(r.Archived ? { archived: true } : {}),
      ...(r.Card ? { card: parseJson(r.Card) } : {}),
    })),
    menus: menus.map((m) => ({
      id: m.Id, name: m.Name,
      categories: (catMap.get(m.Id) ?? []).map((c) => ({
        id: c.Id, name: c.Name,
        items: (itemMap.get(c.Id) ?? []).map((i) => ({ productId: i.ProductId, price: num(i.Price), oldPrice: num(i.OldPrice), ...(i.Hidden || legacyHidden.has(i.ProductId) ? { hidden: true } : {}) })),
      })),
    })),
    toppings: tops.map((t) => ({
      id: t.Id, name: t.Name, price: num(t.Price),
      line: linesOf('topping', t.Id)[0] ?? { id: `${t.Id}_l`, type: 'ingredient', label: '', qty: 0, yieldPct: 100 },
    })),
    suppliers: sups.map((s) => ({ id: s.Id, name: s.Name, ...(s.Phone ? { phone: s.Phone } : {}), ...(s.Notes ? { notes: s.Notes } : {}), ...(s.LeadDays !== null && s.LeadDays !== undefined ? { leadDays: s.LeadDays } : {}) })),
    supplierItems: sItems.map((s) => ({
      id: s.Id, name: s.Name, ingredientId: s.IngredientId ?? null, date: isoDate(s.ItemDate),
      prices: Object.fromEntries((spMap.get(s.Id) ?? []).map((p) => [p.SupplierId, num(p.Price)])),
    })),
    sales: salesOut,
    scenarios: scen.map((s) => ({ id: s.Id, name: s.Name, createdAt: isoDate(s.CreatedAt), changes: JSON.parse(s.ChangesJson), ...(s.PriceJson ? { price: JSON.parse(s.PriceJson) } : {}) })),
    importIssues: issues.map((i) => ({ level: i.Level, area: i.Area ?? '', item: i.Item ?? '', message: i.Message ?? '' })),
  };
}

export async function isEmpty() {
  const pool = await getPool();
  const r = await pool.request().query(`SELECT (SELECT COUNT(*) FROM ${T('Ingredients')}) + (SELECT COUNT(*) FROM ${T('Products')}) + (SELECT COUNT(*) FROM ${T('Menus')}) AS n`);
  return r.recordset[0].n === 0;
}

// ------------------------------------------------------------------ yazma
const req = (tx) => new sql.Request(tx);

async function del(tx, table, where, params) {
  const r = req(tx);
  for (const [k, [type, v]] of Object.entries(params)) r.input(k, type, v);
  await r.query(`DELETE FROM ${T(table)} WHERE ${where}`);
}

/** UPDATE; satır yoksa INSERT */
async function upsert(tx, table, id, cols) {
  const r = req(tx);
  r.input('id', ID, id);
  const names = Object.keys(cols);
  names.forEach((n) => r.input(n, cols[n][0], cols[n][1]));
  const hasModified = ['Ingredients', 'SubRecipes', 'Products'].includes(table);
  await r.query(`
    UPDATE ${T(table)} SET ${names.map((n) => `[${n}]=@${n}`).join(', ')}${hasModified ? ', ModifiedAt=SYSUTCDATETIME()' : ''} WHERE Id=@id;
    IF @@ROWCOUNT = 0
      INSERT INTO ${T(table)} (Id, ${names.map((n) => `[${n}]`).join(', ')}) VALUES (@id, ${names.map((n) => `@${n}`).join(', ')});`);
}

const LINE_COLS = [
  { name: 'OwnerType', type: sql.NVarChar(10) }, { name: 'OwnerId', type: ID }, { name: 'SortOrder', type: sql.Int },
  { name: 'LineId', type: ID }, { name: 'LineType', type: sql.NVarChar(12) }, { name: 'RefId', type: ID },
  { name: 'Label', type: sql.NVarChar(200) }, { name: 'Qty', type: DEC }, { name: 'YieldPct', type: DEC }, { name: 'Amount', type: DEC },
];
const LINE_TYPES = new Set(['ingredient', 'sub', 'product', 'fixed']);
const lineRow = (ownerType, ownerId, l, i) => {
  if (!LINE_TYPES.has(l.type)) throw httpError(400, `Geçersiz satır türü: ${l.type}`);
  return [ownerType, ownerId, i, str(l.id, 64), l.type, l.refId ?? null, str(l.label ?? '', 200), num(l.qty) ?? 0, num(l.yieldPct) ?? 100, l.type === 'fixed' ? num(l.amount) ?? 0 : null];
};

async function replaceLines(tx, ownerType, ownerId, lines) {
  await del(tx, 'RecipeLines', 'OwnerType=@t AND OwnerId=@o', { t: [sql.NVarChar(10), ownerType], o: [ID, ownerId] });
  await insertMany(tx, 'RecipeLines', LINE_COLS, (lines ?? []).map((l, i) => lineRow(ownerType, ownerId, l, i)));
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const need = (o, ...keys) => {
  if (!o || typeof o !== 'object') throw httpError(400, 'Gövde (JSON) eksik');
  for (const k of keys) if (o[k] === undefined || o[k] === null || o[k] === '') throw httpError(400, `Eksik alan: ${k}`);
};

const ALLERGEN_IDS = new Set(['gluten', 'crustacean', 'egg', 'fish', 'peanut', 'soy', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphite', 'lupin', 'mollusc']);
function parseJson(v) { if (!v) return null; try { return JSON.parse(v); } catch { return null; } }
function cleanAllergens(a) {
  if (!Array.isArray(a)) return null;
  return JSON.stringify([...new Set(a.filter((x) => ALLERGEN_IDS.has(x)))]);
}
/** Barkod: yalnızca rakam/harf (EAN, UPC, iç kod), en çok 20 adet */
function cleanBarcodes(a) {
  if (!Array.isArray(a)) return null;
  const list = [...new Set(a.map((x) => String(x ?? '').trim().replace(/\s+/g, '')).filter((x) => /^[0-9A-Za-z\-.]{3,40}$/.test(x)))].slice(0, 20);
  return list.length ? JSON.stringify(list) : null;
}
function cleanNutrition(n) {
  if (!n || typeof n !== 'object') return null;
  const o = {};
  for (const k of ['kcal', 'protein', 'fat', 'carbs']) { const v = n[k] === null || n[k] === undefined || n[k] === '' ? NaN : Number(n[k]); o[k] = !Number.isFinite(v) || v < 0 ? null : Math.round(v * 100) / 100; }
  return Object.values(o).every((v) => v === null) ? null : JSON.stringify(o);
}

/** Reçete kartı: adımlar (metin + isteğe bağlı fotoğraf), hazırlık/pişirme süresi, servis notu, menü açıklaması */
function cleanCard(c) {
  if (!c || typeof c !== 'object') return null;
  const mins = (v) => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) || n < 0 ? null : Math.round(n); };
  const out = {
    steps: (Array.isArray(c.steps) ? c.steps : []).slice(0, 60).map((s, k) => ({
      id: String(s?.id ?? `s${k}`).slice(0, 64), text: String(s?.text ?? '').slice(0, 2000), ...(s?.imageUrl ? { imageUrl: String(s.imageUrl).slice(0, 1000) } : {}),
    })).filter((s) => s.text || s.imageUrl),
    prepMinutes: mins(c.prepMinutes), cookMinutes: mins(c.cookMinutes),
    serviceNote: String(c.serviceNote ?? '').slice(0, 2000), description: String(c.description ?? '').slice(0, 1000),
    ...(c.descriptionEn ? { descriptionEn: String(c.descriptionEn).slice(0, 1000) } : {}), ...(c.nameEn ? { nameEn: String(c.nameEn).slice(0, 200) } : {}),
  };
  const empty = !out.steps.length && out.prepMinutes === null && out.cookMinutes === null && !out.serviceNote && !out.description && !out.descriptionEn && !out.nameEn;
  return empty ? null : JSON.stringify(out);
}

const writers = {
  async ingredients(tx, x) {
    need(x, 'id', 'name');
    await upsert(tx, 'Ingredients', x.id, {
      Name: [sql.NVarChar(200), str(x.name, 200)], GroupName: [sql.NVarChar(100), str(x.group || 'Diğer', 100)],
      Unit: [sql.NVarChar(20), str(x.unit || 'g', 20)], PackageSize: [DEC, num(x.packageSize) ?? 1], PackagePrice: [DEC, num(x.packagePrice) ?? 0],
      VatPct: [sql.Decimal(9, 4), num(x.vatPct) ?? 0], WastePct: [sql.Decimal(9, 4), num(x.wastePct) ?? 0],
      Supplier: [sql.NVarChar(200), str(x.supplier, 200)], Notes: [sql.NVarChar(sql.MAX), x.notes ?? null], UpdatedAt: [sql.Date, toDate(x.updatedAt)],
      MinStock: [DEC, null], // minimum stok artık şubeye özel (BranchStock)
      Allergens: [sql.NVarChar(400), cleanAllergens(x.allergens)], Nutrition: [sql.NVarChar(400), cleanNutrition(x.nutrition)],
      Barcodes: [sql.NVarChar(1000), cleanBarcodes(x.barcodes)],
    });
    await del(tx, 'IngredientPrices', 'IngredientId=@i', { i: [ID, x.id] });
    await insertMany(tx, 'IngredientPrices',
      [{ name: 'IngredientId', type: ID }, { name: 'PriceDate', type: sql.Date }, { name: 'Price', type: DEC }, { name: 'Note', type: sql.NVarChar(500) }],
      (x.priceHistory ?? []).filter((p) => p.date).map((p) => [x.id, toDate(p.date), num(p.price) ?? 0, str(p.note, 500)]));
  },
  async subRecipes(tx, x) {
    need(x, 'id', 'name');
    await upsert(tx, 'SubRecipes', x.id, {
      Name: [sql.NVarChar(200), str(x.name, 200)], YieldQty: [DEC, num(x.yieldQty) ?? 1], YieldUnit: [sql.NVarChar(20), str(x.yieldUnit || 'g', 20)],
      CostFactor: [DEC, num(x.costFactor) ?? 1], Notes: [sql.NVarChar(sql.MAX), x.notes ?? null],
      ImageUrl: [sql.NVarChar(1000), str(x.imageUrl, 1000)], Card: [sql.NVarChar(sql.MAX), cleanCard(x.card)], StockTracked: [sql.Bit, !!x.stockTracked],
    });
    await replaceLines(tx, 'sub', x.id, x.lines);
  },
  async products(tx, x) {
    need(x, 'id', 'name');
    await upsert(tx, 'Products', x.id, {
      Name: [sql.NVarChar(200), str(x.name, 200)], Portions: [DEC, num(x.portions) ?? 1], Notes: [sql.NVarChar(sql.MAX), x.notes ?? null],
      ImageUrl: [sql.NVarChar(1000), str(x.imageUrl, 1000)], Archived: [sql.Bit, !!x.archived], HideInMenu: [sql.Bit, false], // gizleme artık menü satırında (MenuItems.Hidden)
      Card: [sql.NVarChar(sql.MAX), cleanCard(x.card)],
    });
    await replaceLines(tx, 'product', x.id, x.lines);
  },
  async menus(tx, x, sortOrder = 0) {
    need(x, 'id', 'name');
    await upsert(tx, 'Menus', x.id, { Name: [sql.NVarChar(200), str(x.name, 200)], SortOrder: [sql.Int, sortOrder] });
    // kategoriler ve ürünler komple yeniden yazılır (menü küçük bir kayıttır)
    await del(tx, 'MenuCategories', 'MenuId=@m', { m: [ID, x.id] }); // MenuItems ON DELETE CASCADE
    const cats = x.categories ?? [];
    await insertMany(tx, 'MenuCategories',
      [{ name: 'Id', type: ID }, { name: 'MenuId', type: ID }, { name: 'Name', type: sql.NVarChar(200) }, { name: 'SortOrder', type: sql.Int }],
      cats.map((c, i) => [c.id, x.id, str(c.name, 200), i]));
    const rows = [];
    cats.forEach((c) => (c.items ?? []).forEach((it, i) => rows.push([c.id, it.productId, i, num(it.price), num(it.oldPrice), !!it.hidden])));
    if (rows.length) {
      // silinmiş ürünlere ait kayıtları atla (FK hatasını önler)
      const pool = req(tx);
      const existing = new Set((await pool.query(`SELECT Id FROM ${T('Products')}`)).recordset.map((r) => r.Id));
      await insertMany(tx, 'MenuItems',
        [{ name: 'CategoryId', type: ID }, { name: 'ProductId', type: ID }, { name: 'SortOrder', type: sql.Int }, { name: 'Price', type: DEC4 }, { name: 'OldPrice', type: DEC4 }, { name: 'Hidden', type: sql.Bit }],
        rows.filter((r) => existing.has(r[1])));
    }
  },
  async toppings(tx, x, sortOrder = 0) {
    need(x, 'id', 'name');
    await upsert(tx, 'Toppings', x.id, { Name: [sql.NVarChar(200), str(x.name, 200)], Price: [DEC4, num(x.price)], SortOrder: [sql.Int, sortOrder] });
    await replaceLines(tx, 'topping', x.id, x.line ? [x.line] : []);
  },
  async suppliers(tx, x, sortOrder = 0) {
    need(x, 'id', 'name');
    await upsert(tx, 'Suppliers', x.id, {
      Name: [sql.NVarChar(200), str(x.name, 200)], Phone: [sql.NVarChar(50), str(x.phone, 50)], Notes: [sql.NVarChar(sql.MAX), x.notes ?? null], SortOrder: [sql.Int, sortOrder],
      LeadDays: [sql.Int, Number.isInteger(x.leadDays) && x.leadDays >= 0 ? Math.min(x.leadDays, 90) : null],
    });
  },
  async supplierItems(tx, x, sortOrder = 0) {
    need(x, 'id', 'name');
    let ingredientId = x.ingredientId || null;
    if (ingredientId) {
      const r = req(tx); r.input('i', ID, ingredientId);
      if (!(await r.query(`SELECT 1 AS x FROM ${T('Ingredients')} WHERE Id=@i`)).recordset.length) ingredientId = null;
    }
    await upsert(tx, 'SupplierItems', x.id, {
      Name: [sql.NVarChar(300), str(x.name, 300)], IngredientId: [ID, ingredientId], ItemDate: [sql.Date, toDate(x.date)], SortOrder: [sql.Int, sortOrder],
    });
    await del(tx, 'SupplierPrices', 'SupplierItemId=@s', { s: [ID, x.id] });
    const sups = new Set((await req(tx).query(`SELECT Id FROM ${T('Suppliers')}`)).recordset.map((r) => r.Id));
    await insertMany(tx, 'SupplierPrices',
      [{ name: 'SupplierItemId', type: ID }, { name: 'SupplierId', type: ID }, { name: 'Price', type: DEC4 }],
      Object.entries(x.prices ?? {}).filter(([sid, p]) => sups.has(sid) && num(p) > 0).map(([sid, p]) => [x.id, sid, num(p)]));
  },
  async scenarios(tx, x) {
    need(x, 'id', 'name');
    await upsert(tx, 'Scenarios', x.id, {
      Name: [sql.NVarChar(200), str(x.name, 200)], CreatedAt: [sql.Date, toDate(x.createdAt) ?? new Date()], ChangesJson: [sql.NVarChar(sql.MAX), JSON.stringify(x.changes ?? [])],
      PriceJson: [sql.NVarChar(sql.MAX), x.price ? JSON.stringify(x.price) : null],
    });
  },
};

const DELETE_TABLE = {
  ingredients: 'Ingredients', subRecipes: 'SubRecipes', products: 'Products', menus: 'Menus', toppings: 'Toppings',
  suppliers: 'Suppliers', supplierItems: 'SupplierItems', scenarios: 'Scenarios',
};
const OWNER_TYPE = { subRecipes: 'sub', products: 'product', toppings: 'topping' };

export const COLLECTIONS = Object.keys(writers);

/** Kaydı verilen transaction içinde yazar (sürüm kontrolü ve değişiklik kaydı ile birlikte kullanılır) */
export function writeEntityTx(tx, collection, entity, sortOrder = 0) {
  const w = writers[collection];
  if (!w) throw httpError(404, `Bilinmeyen koleksiyon: ${collection}`);
  return w(tx, entity, sortOrder);
}

export async function deleteEntityTx(tx, collection, id) {
  const table = DELETE_TABLE[collection];
  if (!table) throw httpError(404, `Bilinmeyen koleksiyon: ${collection}`);
  if (OWNER_TYPE[collection]) await del(tx, 'RecipeLines', 'OwnerType=@t AND OwnerId=@o', { t: [sql.NVarChar(10), OWNER_TYPE[collection]], o: [ID, id] });
  await del(tx, table, 'Id=@id', { id: [ID, id] });
}

/** Tekil belgeler: settings | sales | importIssues */
export function writeSingleTx(tx, key, value) {
  if (key === 'settings') return writeSettings(tx, value);
  if (key === 'sales') return writeSales(tx, value);
  if (key === 'importIssues') {
    if (!Array.isArray(value)) throw httpError(400, 'Dizi bekleniyor');
    return writeIssues(tx, value);
  }
  throw httpError(404, `Bilinmeyen belge: ${key}`);
}

export function putEntity(collection, entity, sortOrder) {
  const w = writers[collection];
  if (!w) throw httpError(404, `Bilinmeyen koleksiyon: ${collection}`);
  return withTx((tx) => w(tx, entity, sortOrder));
}

export function deleteEntity(collection, id) {
  const table = DELETE_TABLE[collection];
  if (!table) throw httpError(404, `Bilinmeyen koleksiyon: ${collection}`);
  return withTx(async (tx) => {
    if (OWNER_TYPE[collection]) await del(tx, 'RecipeLines', 'OwnerType=@t AND OwnerId=@o', { t: [sql.NVarChar(10), OWNER_TYPE[collection]], o: [ID, id] });
    await del(tx, table, 'Id=@id', { id: [ID, id] });
  });
}

async function writeSettings(tx, settings, meta) {
  const rows = [['settings', settings], ...(meta ? [['meta', meta]] : [])];
  for (const [k, v] of rows) {
    const r = req(tx);
    r.input('k', sql.NVarChar(100), k);
    r.input('v', sql.NVarChar(sql.MAX), JSON.stringify(v ?? {}));
    await r.query(`UPDATE ${T('Settings')} SET [Value]=@v WHERE [Key]=@k; IF @@ROWCOUNT=0 INSERT INTO ${T('Settings')} ([Key],[Value]) VALUES (@k,@v);`);
  }
}

export const putSettings = (settings) => withTx((tx) => writeSettings(tx, settings));

async function writeSales(tx, sales) {
  await req(tx).query(`DELETE FROM ${T('Sales')}`);
  const menus = new Set((await req(tx).query(`SELECT Id FROM ${T('Menus')}`)).recordset.map((r) => r.Id));
  const prods = new Set((await req(tx).query(`SELECT Id FROM ${T('Products')}`)).recordset.map((r) => r.Id));
  const rows = [];
  for (const [m, byP] of Object.entries(sales ?? {}))
    for (const [p, q] of Object.entries(byP ?? {})) if (menus.has(m) && prods.has(p) && Number(q) > 0) rows.push([m, p, Math.round(Number(q))]);
  await insertMany(tx, 'Sales', [{ name: 'MenuId', type: ID }, { name: 'ProductId', type: ID }, { name: 'Qty', type: sql.Int }], rows);
}
export const putSales = (sales) => withTx((tx) => writeSales(tx, sales));

async function writeIssues(tx, issues) {
  await req(tx).query(`DELETE FROM ${T('ImportIssues')}`);
  await insertMany(tx, 'ImportIssues',
    [{ name: 'SortOrder', type: sql.Int }, { name: 'Level', type: sql.NVarChar(10) }, { name: 'Area', type: sql.NVarChar(200) }, { name: 'Item', type: sql.NVarChar(300) }, { name: 'Message', type: sql.NVarChar(sql.MAX) }],
    (issues ?? []).map((i, k) => [k, str(i.level, 10), str(i.area, 200), str(i.item, 300), i.message ?? '']));
}
export const putIssues = (issues) => withTx((tx) => writeIssues(tx, issues));

/** Tüm veriyi siler ve verilen AppData ile yeniden yazar (yedek geri yükleme / sıfırlama) */
export function replaceAll(data) {
  need(data, 'ingredients', 'products', 'menus');
  return withTx(async (tx) => {
    // kullanıcılar, oturumlar, değişiklik kaydı ve sürümler veri değildir; geri yükleme/sıfırlamada korunur
    const KEEP = new Set(['BranchStock', 'Roles', 'Users', 'Sessions', 'AuditLog', 'EntityVersions', 'PosMappings', 'PosTemplates', 'PurchaseOrders', 'PurchaseOrderItems', 'Invoices', 'InvoiceMappings', 'Notifications', 'NotificationReads', 'Images', 'EntityHistory', 'Branches', 'Budgets', 'CountTemplates', 'AssistantReports', 'InvoicePdfTemplates']);
    for (const t of [...TABLE_ORDER].reverse().filter((x) => !KEEP.has(x))) await req(tx).query(`DELETE FROM ${T(t)}`);
    await writeSettings(tx, data.settings ?? {}, data.meta ?? { source: '', importedAt: '' });
    for (const x of data.ingredients) await writers.ingredients(tx, x);
    for (const x of data.subRecipes ?? []) await writers.subRecipes(tx, x);
    for (const x of data.products) await writers.products(tx, x);
    // eski yedeklerde "ürünü menüde gizle" ürün üzerindeydi → bulunduğu her menüde gizli satır
    const legacy = new Set((data.products ?? []).filter((p) => p.hideInMenu).map((p) => p.id));
    const menus = legacy.size
      ? data.menus.map((m) => ({ ...m, categories: (m.categories ?? []).map((c) => ({ ...c, items: (c.items ?? []).map((it) => (legacy.has(it.productId) ? { ...it, hidden: true } : it)) })) }))
      : data.menus;
    for (const [i, x] of menus.entries()) await writers.menus(tx, x, i);
    // eski yedeklerde min. stok hammadde kaydındaydı → şubelerde tanımlı değilse her şubeye
    for (const x of (data.ingredients ?? []).filter((i) => Number(i.minStock) > 0)) {
      await req(tx).input('i', ID, x.id).input('v', DEC, Number(x.minStock)).query(`
        INSERT INTO ${T('BranchStock')} (BranchId, IngredientId, MinStock)
          SELECT b.Id, @i, @v FROM (SELECT Id FROM ${T('Branches')} UNION SELECT N'main') b
          WHERE NOT EXISTS (SELECT 1 FROM ${T('BranchStock')} s WHERE s.BranchId = b.Id AND s.IngredientId = @i)`);
    }
    for (const [i, x] of (data.toppings ?? []).entries()) await writers.toppings(tx, x, i);
    for (const [i, x] of (data.suppliers ?? []).entries()) await writers.suppliers(tx, x, i);
    for (const [i, x] of (data.supplierItems ?? []).entries()) await writers.supplierItems(tx, x, i);
    for (const x of data.scenarios ?? []) await writers.scenarios(tx, x);
    await writeSales(tx, data.sales ?? {});
    await writeIssues(tx, data.importIssues ?? []);
    // yedekte stok/satış girişleri varsa geri yükle (Excel başlangıç verisinde yoktur)
    await importStock(tx, { salesOrders: data.salesOrders ?? [], stockMovements: data.stockMovements ?? [], subStockMovements: data.subStockMovements ?? [] });
  });
}
