import type { Ingredient, VarianceRow } from '../types';

/**
 * Stok değerlemesi: alış fiyatı + KDV, temel birim başına.
 * (Reçete maliyetindeki "fire payı" burada eklenmez; kayıp zaten ayrıca ölçülüyor.)
 */
export function stockUnitValue(ing: Pick<Ingredient, 'packagePrice' | 'vatPct' | 'packageSize'>) {
  return (ing.packagePrice * (1 + (ing.vatPct || 0) / 100)) / (ing.packageSize || 1);
}

export interface VarianceLine extends VarianceRow {
  ing: Ingredient;
  unitValue: number;
  /** Gerçek tüketim = açılış + giriş + düzeltme − kapanış */
  actual: number;
  actualValue: number;
  theoreticalValue: number;
  wasteValue: number;
  /** Açıklanamayan kayıp ₺ (+ kayıp, − fazla çıkan) */
  lossValue: number;
  /** Açıklanamayan kaybın teorik tüketime oranı (%) */
  lossPct: number | null;
}

export interface VarianceSummary {
  lines: VarianceLine[];
  counted: number;
  theoretical: number;
  actual: number;
  waste: number;
  loss: number;
  /** Fazla çıkan (eksi kayıp) toplamı, ₺ — pozitif sayı */
  surplus: number;
  lossPct: number | null;
}

/**
 * Sunucudan gelen satırları ₺ değerleriyle birleştirir.
 * Dönem içinde sayılmayan hammaddelerin "gerçek tüketimi" bilinemez; bunlar `counted: false` kalır ve toplamlara katılmaz
 * (yalnızca teorik tüketimleri gösterilir).
 */
export function buildVariance(rows: VarianceRow[], ingredients: Ingredient[]): VarianceSummary {
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const lines: VarianceLine[] = [];
  for (const r of rows) {
    const ing = byId.get(r.ingredientId);
    if (!ing) continue;
    const unitValue = stockUnitValue(ing);
    const actual = r.opening + r.purchased + r.adjusted - r.closing;
    lines.push({
      ...r, ing, unitValue, actual,
      actualValue: actual * unitValue,
      theoreticalValue: r.sold * unitValue,
      wasteValue: r.wasted * unitValue,
      lossValue: r.unexplained * unitValue,
      lossPct: r.sold > 0 ? (r.unexplained / r.sold) * 100 : null,
    });
  }
  lines.sort((a, b) => Number(b.counted) - Number(a.counted) || b.lossValue - a.lossValue || b.theoreticalValue - a.theoreticalValue);
  const c = lines.filter((l) => l.counted);
  const sum = (f: (l: VarianceLine) => number) => c.reduce((a, l) => a + f(l), 0);
  const theoretical = sum((l) => l.theoreticalValue);
  const loss = sum((l) => l.lossValue);
  return {
    lines, counted: c.length, theoretical, actual: sum((l) => l.actualValue), waste: sum((l) => l.wasteValue),
    loss, surplus: -c.filter((l) => l.lossValue < 0).reduce((a, l) => a + l.lossValue, 0),
    lossPct: theoretical > 0 ? (loss / theoretical) * 100 : null,
  };
}

/** Ardışık sayım günlerinden dönemler: [[önceki, sonraki], …] (en yenisi sonda) */
export function countPeriods(dates: string[], max = 6): [string, string][] {
  const asc = [...new Set(dates)].sort();
  const out: [string, string][] = [];
  for (let i = 1; i < asc.length; i++) out.push([asc[i - 1], asc[i]]);
  return out.slice(-max);
}
