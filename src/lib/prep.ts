import type { CostEngine } from './calc';
import type { RecipeLine } from '../types';

const gross = (l: RecipeLine) => l.qty / ((l.yieldPct || 100) / 100);

export interface PrepRow {
  subId: string;
  /** Satış tahmininden gelen toplam ihtiyaç (çıkış biriminde) */
  need: number;
  /** Eldeki hazırlık stoğu */
  onHand: number;
  /** Hazırlanacak (ihtiyaç − elde, eksi olamaz; yuvarlanmış) */
  toPrepare: number;
  /** Bu ara reçeteyi doğrudan kullanan ürünler / ara reçeteler ve miktarları */
  usedBy: { name: string; qty: number }[];
}

/**
 * Beklenen satıştan hazırlık listesi.
 * Ürünlerin reçetelerindeki ara reçeteler (iç ürünler dahil) toplanır; elde olan düşülür.
 * İç içe ara reçetelerde (ör. pizza sosu içinde domates sos) iç ihtiyaç, dıştakinin hazırlanacak miktarından hesaplanır.
 */
export function prepPlan(
  engine: CostEngine,
  items: { productId: string; qty: number }[],
  onHand: (subId: string) => number,
  round: (subId: string, q: number) => number = (_s, q) => q,
): PrepRow[] {
  const need = new Map<string, number>();
  const usedBy = new Map<string, Map<string, number>>();
  const add = (subId: string, q: number, by: string) => {
    need.set(subId, (need.get(subId) ?? 0) + q);
    const m = usedBy.get(subId) ?? new Map<string, number>();
    m.set(by, (m.get(by) ?? 0) + q);
    usedBy.set(subId, m);
  };
  // 1) ürünlerden doğrudan ara reçete ihtiyacı (iç ürünler açılır, ara reçetede durulur)
  const walkProduct = (pid: string, qty: number, byName: string, depth: number) => {
    const p = engine.product(pid);
    if (!p || depth > 25) return;
    const f = qty / (p.portions || 1);
    for (const l of p.lines) {
      if (!l.refId || l.type === 'fixed' || l.type === 'ingredient') continue;
      const q = gross(l) * f;
      if (!q) continue;
      if (l.type === 'sub' && engine.sub(l.refId)) add(l.refId, q, byName);
      else if (l.type === 'product') walkProduct(l.refId, q, byName, depth + 1);
    }
  };
  for (const it of items) if (it.qty > 0) walkProduct(it.productId, it.qty, engine.product(it.productId)?.name ?? '?', 0);

  // 2) ara reçeteleri dıştan içe sırala (kullanan, kullanılandan önce)
  const children = (sid: string) => (engine.sub(sid)?.lines ?? []).filter((l) => l.type === 'sub' && l.refId && engine.sub(l.refId));
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (sid: string, depth: number) => {
    if (seen.has(sid) || depth > 25) return;
    seen.add(sid);
    children(sid).forEach((l) => visit(l.refId!, depth + 1));
    order.push(sid);
  };
  const all = new Set<string>(need.keys());
  // iç ara reçeteleri de kapsa
  const collect = (sid: string, depth: number) => { if (depth > 25) return; children(sid).forEach((l) => { if (!all.has(l.refId!)) { all.add(l.refId!); collect(l.refId!, depth + 1); } }); };
  [...all].forEach((sid) => collect(sid, 0));
  [...all].forEach((sid) => visit(sid, 0));
  order.reverse();

  // 3) dıştan içe: hazırlanacak miktar, içteki ihtiyacı doğurur
  const out: PrepRow[] = [];
  for (const sid of order) {
    const s = engine.sub(sid)!;
    const n = need.get(sid) ?? 0;
    const have = Math.max(0, onHand(sid));
    const toPrepare = n > have ? round(sid, n - have) : 0;
    if (toPrepare > 0 && s.yieldQty) {
      for (const l of children(sid)) add(l.refId!, gross(l) * (toPrepare / s.yieldQty), s.name);
    }
    if (n > 0 || have > 0) {
      out.push({ subId: sid, need: n, onHand: have, toPrepare, usedBy: [...(usedBy.get(sid) ?? new Map()).entries()].map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty) });
    }
  }
  // iç ara reçetelerin ihtiyacı sonradan eklendiği için satırları güncelle
  for (const r of out) r.need = need.get(r.subId) ?? 0;
  return out;
}

/** Hazırlık miktarını pratik bir adıma yuvarlar: adet → tam sayı yukarı; g/ml → 1 kg/lt altı 50'lik, üstü 100'lük */
export function roundPrep(unit: string, q: number) {
  if (q <= 0) return 0;
  if (unit === 'g' || unit === 'ml') return Math.ceil(q / (q < 1000 ? 50 : 100)) * (q < 1000 ? 50 : 100);
  if (unit === 'kg' || unit === 'lt') return Math.ceil(q * 10) / 10;
  return Math.ceil(q - 1e-9);
}

export const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
