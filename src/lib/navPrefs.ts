/**
 * Sol menünün kişisel düzeni: favoriler, gizlenen sayfalar, kapalı gruplar, grup/sayfa sırası.
 * Kullanıcı hesabına kaydedilir (her cihazda aynı).
 */
import { create } from 'zustand';
import { api } from './api';

export interface NavPrefs {
  /** Favori sayfalar, gösterim sırasıyla */
  favorites: string[];
  hidden: string[];
  /** Kapalı (daraltılmış) gruplar */
  collapsed: string[];
  groupOrder: string[];
  /** grup id → sayfa sırası */
  itemOrder: Record<string, string[]>;
  /** Kişisel adlar: sayfa id'si veya "group:<id>" → ad */
  labels: Record<string, string>;
}

export const DEFAULT_NAV: NavPrefs = { favorites: [], hidden: [], collapsed: [], groupOrder: [], itemOrder: {}, labels: {} };

const strs = (v: unknown, max = 200) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length <= 120))].slice(0, max) : []);

/** Sunucudan / yerelden gelen veriyi güvenli biçime getirir */
export function cleanNav(v: unknown): NavPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const io = (o.itemOrder && typeof o.itemOrder === 'object' ? o.itemOrder : {}) as Record<string, unknown>;
  return {
    favorites: strs(o.favorites, 30),
    hidden: strs(o.hidden),
    collapsed: strs(o.collapsed, 50),
    groupOrder: strs(o.groupOrder, 50),
    itemOrder: Object.fromEntries(Object.entries(io).slice(0, 50).map(([k, x]) => [k, strs(x)])),
    labels: Object.fromEntries(Object.entries((o.labels && typeof o.labels === 'object' ? o.labels : {}) as Record<string, unknown>)
      .filter(([k, x]) => k.length <= 120 && typeof x === 'string' && x.trim())
      .slice(0, 200).map(([k, x]) => [k, (x as string).trim().slice(0, 60)])),
  };
}

/** Kayıtlı sıraya göre dizer; sırada olmayanlar (yeni eklenen sayfalar) varsayılan yerlerini korur ve sona eklenir */
export function applyOrder<T extends { id: string }>(items: T[], order: string[] | undefined): T[] {
  if (!order?.length) return items;
  const pos = new Map(order.map((id, i) => [id, i]));
  const known = items.filter((x) => pos.has(x.id)).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
  return [...known, ...items.filter((x) => !pos.has(x.id))];
}

/** Listede bir öğeyi yukarı (-1) / aşağı (+1) taşır */
export function move(ids: string[], id: string, dir: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export const toggleIn = (list: string[], id: string, on?: boolean) => {
  const has = list.includes(id);
  const want = on ?? !has;
  return want === has ? list : want ? [...list, id] : list.filter((x) => x !== id);
};

/** Adrese karşılık gelen menü sayfası: en uzun eşleşen yol ("/" yalnızca tam eşleşir) */
export function matchItem<T extends { id: string; to: string }>(items: T[], path: string): T | null {
  let best: T | null = null;
  for (const it of items) {
    const base = it.to.split('?')[0];
    const ok = base === '/' ? path === '/' : path === base || path.startsWith(base + '/');
    if (ok && (!best || base.length > best.to.split('?')[0].length)) best = it;
  }
  return best;
}

/** Kişisel ad: boş ya da varsayılanla aynıysa kayıt silinir */
export const setLabel = (labels: Record<string, string>, key: string, value: string, fallback: string) => {
  const v = value.trim().slice(0, 60);
  const next = { ...labels };
  if (!v || v === fallback) delete next[key]; else next[key] = v;
  return next;
};

// ------------------------------------------------------------------ durum
const localKey = (uid: string) => `cost-app-nav:${uid}`;
const readLocal = <T,>(k: string, f: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : f; } catch { return f; } };
const writeLocal = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* yok say */ } };

interface NavState {
  uid: string | null;
  prefs: NavPrefs;
  editing: boolean;
  load: (uid: string) => void;
  update: (fn: (p: NavPrefs) => NavPrefs) => void;
  reset: () => void;
  setEditing: (v: boolean) => void;
}

let timer: ReturnType<typeof setTimeout> | undefined;
const saveRemote = (p: NavPrefs) => {
  clearTimeout(timer);
  // art arda tıklamalar tek istekte gider; kaydedilemezse yerel kopya kalır, sonraki değişiklikte tekrar denenir
  timer = setTimeout(() => { api.saveUiPrefs({ nav: p }).catch(() => {}); }, 800);
};

export const useNav = create<NavState>((set, get) => ({
  uid: null,
  prefs: DEFAULT_NAV,
  editing: false,
  load: (uid) => {
    // önce bu cihazdaki kopya (anında), ardından hesaptaki kayıt
    set({ uid, prefs: cleanNav(readLocal(localKey(uid), {})), editing: false });
    api.uiPrefs().then((r) => {
      if (get().uid !== uid || !r?.nav) return;
      const prefs = cleanNav(r.nav);
      writeLocal(localKey(uid), prefs);
      set({ prefs });
    }).catch(() => {});
  },
  update: (fn) => {
    const { uid, prefs } = get();
    const next = cleanNav(fn(prefs));
    set({ prefs: next });
    if (uid) { writeLocal(localKey(uid), next); saveRemote(next); }
  },
  reset: () => get().update(() => DEFAULT_NAV),
  setEditing: (editing) => set({ editing }),
}));
