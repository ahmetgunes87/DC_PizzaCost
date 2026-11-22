import { create } from 'zustand';
import { useStore, type Store } from '../store';
import type { AppData } from '../types';
import { api } from './api';

/**
 * Durum değişikliklerini sunucuya yansıtır.
 *
 * Store immer kullandığı için değişmeyen kayıtlar aynı referansı korur. Her değişiklikte
 * önceki ve yeni durumdaki koleksiyonlar karşılaştırılır; yalnızca değişen kayıtlar PUT,
 * silinenler DELETE olarak kuyruğa alınır. Kuyruk kısa bir gecikmeyle (debounce) sırayla
 * gönderilir; aynı kayda art arda yapılan değişiklikler tek isteğe indirgenir.
 */

const COLLECTIONS = ['ingredients', 'subRecipes', 'products', 'menus', 'toppings', 'suppliers', 'supplierItems', 'scenarios'] as const;
type Coll = (typeof COLLECTIONS)[number];

interface Op { method: 'PUT' | 'DELETE'; url: string; body?: unknown }

export type SyncStatus = 'idle' | 'saving' | 'error';
export const useSync = create<{ status: SyncStatus; error: string | null; pending: number; lastSaved: Date | null }>(() => ({
  status: 'idle', error: null, pending: 0, lastSaved: null,
}));

const queue = new Map<string, Op>();
let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let suppress = 0;
const DEBOUNCE_MS = 500;

const setPending = () => useSync.setState({ pending: queue.size });

function enqueue(key: string, op: Op) {
  queue.set(key, op);
  setPending();
  if (useSync.getState().status !== 'error') schedule();
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void flush(); }, DEBOUNCE_MS);
}

/** Bekleyen tüm değişiklikleri gönderir. Hata olursa kalanlar kuyrukta bekler. */
export function flush(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  if (running) return running.then(() => (queue.size ? flush() : undefined));
  if (!queue.size) return Promise.resolve();
  running = (async () => {
    useSync.setState({ status: 'saving', error: null });
    try {
      while (queue.size) {
        const [key, op] = queue.entries().next().value as [string, Op];
        if (op.method === 'PUT') await api.put(op.url, op.body);
        else await api.del(op.url);
        // gönderim sırasında aynı kayıt yeniden değiştiyse yeni hali kuyrukta kalsın
        if (queue.get(key) === op) queue.delete(key);
        setPending();
      }
      useSync.setState({ status: 'idle', lastSaved: new Date() });
    } catch (e) {
      useSync.setState({ status: 'error', error: (e as Error).message });
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Hata sonrası yeniden dene */
export function retry() {
  useSync.setState({ status: 'idle', error: null });
  return flush();
}

/** Bekleyen değişiklikleri atar ve sunucudaki güncel veriyi yükler */
export async function discardAndReload() {
  queue.clear();
  setPending();
  useSync.setState({ status: 'idle', error: null });
  await loadFromServer();
}

/** Senkronizasyonu tetiklemeden store'u verilen veriyle doldurur */
export function hydrate(d: AppData) {
  suppress++;
  try { useStore.getState().hydrate(d); } finally { suppress--; }
}

export async function loadFromServer() {
  hydrate(await api.load());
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
      if (before.get(x.id) !== x) enqueue(`${c}:${x.id}`, { method: 'PUT', url: `/api/${c}/${encodeURIComponent(x.id)}?sort=${i}`, body: x });
    });
    for (const id of before.keys()) if (!after.has(id)) enqueue(`${c}:${id}`, { method: 'DELETE', url: `/api/${c as Coll}/${encodeURIComponent(id)}` });
  }
  if (next.settings !== prev.settings) enqueue('settings', { method: 'PUT', url: '/api/settings', body: next.settings });
  if (next.sales !== prev.sales) enqueue('sales', { method: 'PUT', url: '/api/sales', body: next.sales });
  if (next.importIssues !== prev.importIssues) enqueue('importIssues', { method: 'PUT', url: '/api/import-issues', body: next.importIssues });
}

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  useStore.subscribe((next, prev) => { if (!suppress) diff(next, prev); });
  window.addEventListener('beforeunload', (e) => {
    if (queue.size || running) {
      void flush();
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
