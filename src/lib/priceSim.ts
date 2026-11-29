import type { Settings } from '../types';
import { analyze, categorySettings, netOf, roundUp, type MenuRow, type PriceAnalysis } from './calc';

/** Satış fiyatı zammı kuralı: tüm menü, bir kategori ya da tek ürün */
export type PriceRule = { key: string; kind: 'all' | 'category' | 'product'; ref: string; pct: number };

/** Satıra uyan kuralların bileşik yüzdesi; hiçbir kural uymuyorsa null */
export function rulePct(rules: PriceRule[], row: Pick<MenuRow, 'categoryName' | 'item'>): number | null {
  let f = 1;
  let hit = false;
  for (const r of rules) {
    const ok = r.kind === 'all' || (r.kind === 'category' && r.ref === row.categoryName) || (r.kind === 'product' && r.ref === row.item.productId);
    if (!ok) continue;
    hit = true;
    f *= 1 + r.pct / 100;
  }
  return hit ? (f - 1) * 100 : null;
}

export interface PriceSimLine {
  row: MenuRow;
  /** Bileşik zam yüzdesi (elle girilen fiyatta gerçekleşen yüzde) */
  pct: number;
  newPrice: number | null;
  manual: boolean;
  changed: boolean;
  b: PriceAnalysis;
  qty: number;
  revenueNow: number;
  revenueNew: number;
  profitNow: number;
  profitNew: number;
}

export interface PriceSimResult {
  lines: PriceSimLine[];
  revenueNow: number;
  revenueNew: number;
  profitNow: number;
  profitNew: number;
  hasSales: boolean;
}

/**
 * Menü satırlarına satış fiyatı zammı uygular.
 * - overrides: productId → elle girilen yeni fiyat (kurallardan önceliklidir)
 * - sales: productId → aylık satış adedi
 * - volumePct: zam yapılan ürünlerde beklenen adet değişimi (ör. −5 = %5 daha az satış)
 */
export function simulatePrices(
  rows: MenuRow[],
  rules: PriceRule[],
  overrides: Record<string, number>,
  s: Settings,
  sales: Record<string, number> = {},
  volumePct = 0,
): PriceSimResult {
  const lines = rows.map((row): PriceSimLine => {
    const price = row.item.price && row.item.price > 0 ? row.item.price : null;
    const ov = overrides[row.item.productId];
    const rp = rulePct(rules, row);
    let newPrice = price;
    let manual = false;
    if (ov !== undefined && ov > 0) { newPrice = ov; manual = true; }
    else if (price !== null && rp !== null) newPrice = roundUp(price * (1 + rp / 100), s.roundTo);
    const changed = price !== null && newPrice !== null && Math.abs(newPrice - price) > 1e-9;
    const pct = price && newPrice ? ((newPrice - price) / price) * 100 : 0;
    const b = analyze(row.a.cost, newPrice, categorySettings(s, row.categoryName));
    const qty = sales[row.item.productId] ?? 0;
    const qtyNew = changed ? qty * (1 + volumePct / 100) : qty;
    const unitProfit = (p: number | null) => (p ? netOf(p, s) - row.a.cost : 0);
    return {
      row, pct, newPrice, manual, changed, b, qty,
      revenueNow: (price ?? 0) * qty,
      revenueNew: (newPrice ?? 0) * qtyNew,
      profitNow: unitProfit(price) * qty,
      profitNew: unitProfit(newPrice) * qtyNew,
    };
  });
  const sum = (k: 'revenueNow' | 'revenueNew' | 'profitNow' | 'profitNew') => lines.reduce((a, l) => a + l[k], 0);
  return {
    lines,
    revenueNow: sum('revenueNow'),
    revenueNew: sum('revenueNew'),
    profitNow: sum('profitNow'),
    profitNew: sum('profitNew'),
    hasSales: Object.values(sales).some((q) => q > 0),
  };
}
