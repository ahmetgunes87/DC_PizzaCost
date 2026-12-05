import { create } from 'zustand';
import { useStore, type Store } from '../store';
import type { AppData } from '../types';
import { ApiError, api, type LoadedData } from './api';
import { money, qty as fmtQty } from './format';

/**
 * Taslak / kaydet modeli.
 *
 * Arayüzdeki düzenlemeler önce yalnızca yerel durumda (taslak) yapılır. Store immer kullandığı için
 * değişmeyen kayıtlar aynı referansı korur; her değişiklikte koleksiyonlar karşılaştırılıp değişen
 * kayıtlar "bekleyen değişiklik" olarak işaretlenir. Kullanıcı "Kaydet"e basıp onaylayınca bekleyen
 * değişiklikler sırayla veritabanına yazılır. Bir kayıt son kaydedilen haline geri getirilirse
 * bekleyen listeden kendiliğinden düşer.
 */

const COLLECTIONS = ['ingredients', 'subRecipes', 'products', 'menus', 'toppings', 'suppliers', 'supplierItems', 'scenarios'] as const;
type Coll = (typeof COLLECTIONS)[number];
type Single = 'settings' | 'sales' | 'importIssues';

/** Yazma sırası: önce başka kayıtların referans verdiği kayıtlar */
const ORDER: (Coll | Single)[] = ['settings', 'ingredients', 'subRecipes', 'products', 'menus', 'toppings', 'suppliers', 'supplierItems', 'scenarios', 'sales', 'importIssues'];

const LABEL: Record<Coll | Single, string> = {
  ingredients: 'Hammadde', subRecipes: 'Ara reçete', products: 'Ürün', menus: 'Menü', toppings: 'Topping', suppliers: 'Tedarikçi',
  supplierItems: 'Tedarikçi fiyatı', scenarios: 'Senaryo', settings: 'Ayarlar', sales: 'Aylık satış adetleri', importIssues: 'Veri kontrol kayıtları',
};

interface Pending {
  coll: Coll | Single;
  id: string | null;
  op: 'put' | 'delete';
  value: unknown;
  sort: number;
}

export interface ChangeSummary {
  key: string;
  kind: 'new' | 'update' | 'delete';
  area: string;
  name: string;
  details: string[];
}

export type SyncStatus = 'idle' | 'saving' | 'error' | 'conflict';
/** Başka bir kullanıcının aynı kaydı arada değiştirdiği durum */
export interface Conflict { key: string; area: string; name: string; modifiedBy: string | null; modifiedAt: string | null }
export const useSync = create<{ status: SyncStatus; error: string | null; pending: number; lastSaved: Date | null; conflict: Conflict | null }>(() => ({
  status: 'idle', error: null, pending: 0, lastSaved: null, conflict: null,
}));

const pending = new Map<string, Pending>();
/** Son yüklenen/kaydedilen hal (karşılaştırma ve değişiklik açıklaması için) */
const baseline = new Map<string, unknown>();
/** Sunucudaki kayıt sürümleri ("products:p1" → 3). Yazarken bilinen sürüm gönderilir; uyuşmazsa çakışma. */
const versions = new Map<string, number>();
/** Kullanıcının "üzerine yaz" dediği kayıtlar */
const forceKeys = new Set<string>();
let suppress = 0;
let saving: Promise<boolean> | null = null;

const keyOf = (coll: Coll | Single, id: string | null) => (id ? `${coll}:${id}` : coll);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const publish = () => useSync.setState({ pending: pending.size });

function setBaseline(d: AppData) {
  baseline.clear();
  for (const c of COLLECTIONS) for (const x of (d[c] ?? []) as { id: string }[]) baseline.set(keyOf(c, x.id), x);
  baseline.set('settings', d.settings);
  baseline.set('sales', d.sales);
  baseline.set('importIssues', d.importIssues);
}

function mark(coll: Coll | Single, id: string | null, op: 'put' | 'delete', value: unknown, sort = 0) {
  const key = keyOf(coll, id);
  const base = baseline.get(key);
  if (op === 'put' && base !== undefined && same(base, value)) pending.delete(key); // eski haline döndü
  else if (op === 'delete' && base === undefined) pending.delete(key); // kaydedilmeden silinen yeni kayıt
  else pending.set(key, { coll, id, op, value, sort });
  publish();
}

function diff(next: Store, prev: Store) {
  for (const c of COLLECTIONS) {
    const a = prev[c] as { id: string }[] | undefined;
    const b = next[c] as { id: string }[] | undefined;
    if (a === b) continue;
    const before = new Map((a ?? []).map((x) => [x.id, x]));
    const after = new Set<string>();
    (b ?? []).forEach((x, i) => {
      after.add(x.id);
      if (before.get(x.id) !== x) mark(c, x.id, 'put', x, i);
    });
    for (const id of before.keys()) if (!after.has(id)) mark(c, id, 'delete', null);
  }
  if (next.settings !== prev.settings) mark('settings', null, 'put', next.settings);
  if (next.sales !== prev.sales) mark('sales', null, 'put', next.sales);
  if (next.importIssues !== prev.importIssues) mark('importIssues', null, 'put', next.importIssues);
}

export const hasPending = () => pending.size > 0;

/** Bekleyen değişiklikleri onaylandıktan sonra veritabanına yazar. Başarılıysa true döner. */
export function saveAll(): Promise<boolean> {
  if (saving) return saving;
  if (!pending.size) return Promise.resolve(true);
  const rank = (p: Pending) => (p.op === 'delete' ? 100 : 0) + ORDER.indexOf(p.coll);
  saving = (async () => {
    useSync.setState({ status: 'saving', error: null, conflict: null });
    const ops = [...pending.entries()].sort((a, b) => rank(a[1]) - rank(b[1]));
    let current: [string, Pending] | null = null;
    try {
      for (const entry of ops) {
        const [key, p] = entry;
        current = entry;
        if (pending.get(key) !== p) continue; // kaydederken yeniden değişti; sonraki kayda kalsın
        const v = versions.get(key) ?? 0; // 0: sunucuda henüz yok (yeni kayıt)
        const force = forceKeys.has(key);
        let res: { version?: number } | null = null;
        if (p.coll === 'settings' || p.coll === 'sales' || p.coll === 'importIssues') {
          res = await api.put(p.coll === 'importIssues' ? '/api/import-issues' : `/api/${p.coll}`, p.value, v, force);
        } else if (p.op === 'put') {
          res = await api.put(`/api/${p.coll}/${encodeURIComponent(p.id!)}?sort=${p.sort}`, p.value, v, force);
        } else {
          await api.del(`/api/${p.coll}/${encodeURIComponent(p.id!)}`, v, force);
        }
        if (p.op === 'put') { baseline.set(key, p.value); if (res?.version) versions.set(key, res.version); }
        else { baseline.delete(key); versions.delete(key); }
        forceKeys.delete(key);
        if (pending.get(key) === p) pending.delete(key);
        publish();
      }
      useSync.setState({ status: 'idle', lastSaved: new Date() });
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && current) {
        const [key, p] = current;
        const d = (e.details ?? {}) as { modifiedBy?: string; modifiedAt?: string; version?: number };
        const val = (p.value ?? baseline.get(key)) as { name?: string } | null;
        useSync.setState({
          status: 'conflict', error: e.message,
          conflict: { key, area: LABEL[p.coll], name: val?.name ?? LABEL[p.coll], modifiedBy: d.modifiedBy ?? null, modifiedAt: d.modifiedAt ?? null },
        });
      } else {
        useSync.setState({ status: 'error', error: (e as Error).message });
      }
      return false;
    } finally {
      saving = null;
    }
  })();
  return saving;
}

/** Çakışmada kullanıcı "benimkini kaydet" derse: o kaydı zorla yazıp kaydetmeye devam eder */
export function overwriteConflict() {
  const c = useSync.getState().conflict;
  if (c) forceKeys.add(c.key);
  return saveAll();
}

/** Bekleyen değişiklikleri atar ve veritabanındaki güncel veriyi yükler */
export async function discardAndReload() {
  await loadFromServer();
}

/** Store'u verilen (veritabanındaki) veriyle doldurur; bekleyen değişiklikler sıfırlanır */
export function hydrate(d: LoadedData | AppData) {
  const { versions: vs, ...data } = d as LoadedData;
  suppress++;
  try { useStore.getState().hydrate(data as AppData); } finally { suppress--; }
  pending.clear();
  forceKeys.clear();
  versions.clear();
  for (const [k, v] of Object.entries(vs ?? {})) versions.set(k, v);
  setBaseline(useStore.getState());
  useSync.setState({ status: 'idle', error: null, pending: 0, conflict: null });
}

export async function loadFromServer() {
  hydrate(await api.load());
}

// ------------------------------------------------------- değişiklik özeti
const n = (v: unknown) => (typeof v === 'number' ? fmtQty(v) : v === null || v === undefined || v === '' ? '—' : String(v));

function fieldDiffs(before: Record<string, unknown>, after: Record<string, unknown>, fields: [string, string, ((v: unknown) => string)?][]) {
  const out: string[] = [];
  for (const [f, label, fmt] of fields) {
    if (!same(before?.[f], after?.[f])) out.push(`${label}: ${(fmt ?? n)(before?.[f])} → ${(fmt ?? n)(after?.[f])}`);
  }
  return out;
}

const moneyF = (v: unknown) => (typeof v === 'number' ? money(v) : '—');

function linesNote(b: { lines?: unknown[] } | undefined, a: { lines?: unknown[] }) {
  if (!b || same(b.lines, a.lines)) return [];
  const bl = b.lines?.length ?? 0, al = a.lines?.length ?? 0;
  return [bl === al ? 'Reçete satırları değişti' : `Reçete satırları: ${bl} → ${al}`];
}

function describe(key: string, p: Pending, data: Store): ChangeSummary {
  const base = baseline.get(key) as Record<string, unknown> | undefined;
  const area = LABEL[p.coll];
  const kind: ChangeSummary['kind'] = p.op === 'delete' ? 'delete' : base === undefined && p.id ? 'new' : 'update';
  const cur = (p.value ?? base) as Record<string, unknown>;
  const name = p.id ? String((cur?.name as string) ?? p.id) : area;
  let details: string[] = [];
  if (kind === 'update' && base) {
    switch (p.coll) {
      case 'ingredients':
        details = fieldDiffs(base, cur, [['name', 'Ad'], ['packagePrice', 'Paket fiyatı', moneyF], ['packageSize', 'Paket miktarı'], ['unit', 'Birim'],
          ['vatPct', 'KDV %'], ['wastePct', 'Fire %'], ['group', 'Grup'], ['supplier', 'Tedarikçi'], ['minStock', 'Min. stok'], ['notes', 'Not']]);
        break;
      case 'products':
        details = [...fieldDiffs(base, cur, [['name', 'Ad'], ['portions', 'Porsiyon'], ['notes', 'Not'],
          ['archived', 'Durum', (v) => (v ? 'Pasif' : 'Aktif')], ['hideInMenu', 'Menüde', (v) => (v ? 'Gizli' : 'Gösteriliyor')]]),
          ...linesNote(base as { lines?: unknown[] }, cur as { lines?: unknown[] })];
        break;
      case 'subRecipes':
        details = [...fieldDiffs(base, cur, [['name', 'Ad'], ['yieldQty', 'Çıkan miktar'], ['yieldUnit', 'Birim'], ['costFactor', 'Ek katsayı'], ['notes', 'Not']]),
          ...linesNote(base as { lines?: unknown[] }, cur as { lines?: unknown[] })];
        break;
      case 'toppings':
        details = [...fieldDiffs(base, cur, [['name', 'Ad'], ['price', 'Satış fiyatı', moneyF]]), ...(same(base.line, cur.line) ? [] : ['Kalem / gramaj değişti'])];
        break;
      case 'menus': {
        const prodName = (id: string) => data.products.find((x) => x.id === id)?.name ?? id;
        type C = { id: string; name: string; items: { productId: string; price: number | null; hidden?: boolean }[] };
        const bc = (base.categories ?? []) as C[], ac = (cur.categories ?? []) as C[];
        const bi = new Map(bc.flatMap((c) => c.items.map((i) => [i.productId, { ...i, cat: c.name }])));
        const ai = new Map(ac.flatMap((c) => c.items.map((i) => [i.productId, { ...i, cat: c.name }])));
        if (!same(base.name, cur.name)) details.push(`Ad: ${n(base.name)} → ${n(cur.name)}`);
        for (const [pid, a] of ai) {
          const b = bi.get(pid);
          if (!b) details.push(`Eklendi: ${prodName(pid)} (${a.cat})`);
          else {
            if (b.price !== a.price) details.push(`${prodName(pid)}: ${moneyF(b.price)} → ${moneyF(a.price)}`);
            if (b.cat !== a.cat) details.push(`${prodName(pid)}: ${b.cat} → ${a.cat}`);
            if (!!b.hidden !== !!a.hidden) details.push(`${prodName(pid)}: menüde ${a.hidden ? 'gizlendi' : 'tekrar gösteriliyor'}`);
          }
        }
        for (const pid of bi.keys()) if (!ai.has(pid)) details.push(`Çıkarıldı: ${prodName(pid)}`);
        const bn = bc.map((c) => c.name).join('|'), an = ac.map((c) => c.name).join('|');
        if (bn !== an) details.push('Kategoriler değişti');
        break;
      }
      case 'supplierItems':
        {
          const ingName = (id: unknown) => (id ? data.ingredients.find((x) => x.id === id)?.name ?? String(id) : '— bağlı değil —');
          details = [...fieldDiffs(base, cur, [['name', 'Ad']]), ...(same(base.prices, cur.prices) ? [] : ['Fiyatlar değişti']),
            ...(base.ingredientId !== cur.ingredientId ? [`Bağlı hammadde: ${ingName(base.ingredientId)} → ${ingName(cur.ingredientId)}`] : [])];
        }
        break;
      case 'settings':
        details = fieldDiffs(base, cur, [['recommendedMultiplier', 'Tavsiye çarpanı'], ['toppingMultiplier', 'Topping çarpanı'], ['targetFoodCostPct', 'Hedef FC %'],
          ['warningFoodCostPct', 'Uyarı eşiği %'], ['roundTo', 'Yuvarlama'], ['defaultVatPct', 'Alış KDV %'], ['salesVatPct', 'Satış KDV %'],
          ['priceIncludesVat', 'Fiyatlar KDV dahil', (v) => (v ? 'Evet' : 'Hayır')], ['currency', 'Para birimi'], ['businessName', 'İşletme adı']]);
        if (!same(base.categoryMultipliers ?? {}, cur.categoryMultipliers ?? {})) details.push('Kategori çarpanları değişti');
        if (!same(base.categoryTargets ?? {}, cur.categoryTargets ?? {})) details.push('Kategori food cost hedefleri değişti');
        break;
      default:
        break;
    }
  }
  return { key, kind, area, name, details };
}

/** Onay penceresinde gösterilecek, okunur değişiklik listesi */
export function pendingSummary(): ChangeSummary[] {
  const data = useStore.getState();
  return [...pending.entries()]
    .sort((a, b) => ORDER.indexOf(a[1].coll) - ORDER.indexOf(b[1].coll))
    .map(([k, p]) => describe(k, p, data));
}

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  useStore.subscribe((next, prev) => { if (!suppress) diff(next, prev); });
  window.addEventListener('beforeunload', (e) => {
    if (pending.size || saving) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
