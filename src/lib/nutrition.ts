import type { CostEngine } from './calc';
import type { Ingredient, Nutrition, RecipeLine, Unit } from '../types';

/** Türk Gıda Kodeksi / AB 1169/2011'deki 14 alerjen */
export const ALLERGENS = [
  { id: 'gluten', label: 'Gluten', hint: 'Buğday, arpa, çavdar, yulaf ve ürünleri' },
  { id: 'crustacean', label: 'Kabuklu deniz ürünleri', hint: 'Karides, yengeç, ıstakoz' },
  { id: 'egg', label: 'Yumurta', hint: '' },
  { id: 'fish', label: 'Balık', hint: '' },
  { id: 'peanut', label: 'Yer fıstığı', hint: '' },
  { id: 'soy', label: 'Soya', hint: '' },
  { id: 'milk', label: 'Süt', hint: 'Laktoz dahil süt ve süt ürünleri' },
  { id: 'nuts', label: 'Sert kabuklu meyveler', hint: 'Badem, fındık, ceviz, kaju, antep fıstığı vb.' },
  { id: 'celery', label: 'Kereviz', hint: '' },
  { id: 'mustard', label: 'Hardal', hint: '' },
  { id: 'sesame', label: 'Susam', hint: '' },
  { id: 'sulphite', label: 'Sülfit', hint: '10 mg/kg üzeri kükürt dioksit' },
  { id: 'lupin', label: 'Acı bakla (lupin)', hint: '' },
  { id: 'mollusc', label: 'Yumuşakçalar', hint: 'Midye, kalamar, ahtapot' },
] as const;
export type AllergenId = (typeof ALLERGENS)[number]['id'];
export const ALLERGEN_LABEL: Record<string, string> = Object.fromEntries(ALLERGENS.map((a) => [a.id, a.label]));
export const ALLERGEN_IDS = new Set<string>(ALLERGENS.map((a) => a.id));

export const NUTRIENTS = [
  { key: 'kcal', label: 'Enerji', unit: 'kcal' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'fat', label: 'Yağ', unit: 'g' },
  { key: 'carbs', label: 'Karbonhidrat', unit: 'g' },
] as const;
export type NutrientKey = (typeof NUTRIENTS)[number]['key'];

/** Besin değerinin hangi miktar için girildiği: kütle/hacimde 100 g/ml, sayılan birimlerde 1 birim */
export function nutritionBasis(unit: Unit | string) {
  if (unit === 'g' || unit === 'kg') return '100 g';
  if (unit === 'ml' || unit === 'cl' || unit === 'lt') return '100 ml';
  return `1 ${unit}`;
}

/** Hammaddenin kendi birimindeki miktarı → besin değeri tabanının (100 g/ml veya 1 birim) katı */
export function basisFactor(unit: Unit | string, qty: number) {
  switch (unit) {
    case 'g': case 'ml': return qty / 100;
    case 'kg': case 'lt': return qty * 10;
    case 'cl': return qty / 10;
    default: return qty;
  }
}

export const hasNutrition = (i: Pick<Ingredient, 'nutrition'>) => !!i.nutrition && i.nutrition.kcal !== null && i.nutrition.kcal !== undefined;
export const hasAllergenInfo = (i: Pick<Ingredient, 'allergens'>) => Array.isArray(i.allergens);

export interface NutritionSummary {
  /** Kesin içerilen alerjenler */
  allergens: string[];
  /** Alerjen bilgisi girilmemiş hammaddeler (liste eksik olabilir) */
  unknownAllergens: string[];
  /** Toplam besin değeri (hesaplanan miktar için) */
  nutrition: Nutrition;
  /** Besin değeri girilmemiş hammaddeler */
  missingNutrition: string[];
  /** Hesaplanan hammadde sayısı */
  ingredients: number;
}

const zero = (): Nutrition => ({ kcal: 0, protein: 0, fat: 0, carbs: 0 });

class Acc {
  allergens = new Set<string>();
  unknown = new Set<string>();
  missing = new Set<string>();
  seen = new Set<string>();
  n = zero();
  constructor(private engine: CostEngine) {}

  lines(lines: RecipeLine[], factor: number, depth: number) {
    if (depth > 25) return;
    for (const l of lines) {
      if (l.type === 'fixed' || !l.refId) continue;
      // besin değeri tabaktaki (net) miktardan hesaplanır; verim kaybı (ayıklanan kısım) tabağa girmez
      const q = l.qty * factor;
      if (l.type === 'ingredient') this.ingredient(l.refId, q);
      else if (l.type === 'sub') {
        const s = this.engine.sub(l.refId);
        if (s && s.yieldQty) this.lines(s.lines, q / s.yieldQty, depth + 1);
      } else if (l.type === 'product') {
        const p = this.engine.product(l.refId);
        if (p) this.lines(p.lines, q / (p.portions || 1), depth + 1);
      }
    }
  }

  ingredient(id: string, q: number) {
    const i = this.engine.ingredient(id);
    if (!i) return;
    this.seen.add(i.id);
    if (hasAllergenInfo(i)) i.allergens!.forEach((a) => this.allergens.add(a));
    else this.unknown.add(i.name);
    if (!q) return;
    if (hasNutrition(i)) {
      const f = basisFactor(i.unit, q);
      for (const k of ['kcal', 'protein', 'fat', 'carbs'] as const) this.n[k] = (this.n[k] ?? 0) + (i.nutrition![k] ?? 0) * f;
    } else this.missing.add(i.name);
  }

  result(): NutritionSummary {
    const order = ALLERGENS.map((a) => a.id as string);
    return {
      allergens: [...this.allergens].sort((a, b) => order.indexOf(a) - order.indexOf(b)),
      unknownAllergens: [...this.unknown].sort((a, b) => a.localeCompare(b, 'tr')),
      nutrition: this.n,
      missingNutrition: [...this.missing].sort((a, b) => a.localeCompare(b, 'tr')),
      ingredients: this.seen.size,
    };
  }
}

/** Ürünün bir porsiyonundaki alerjenler ve besin değeri (ara reçeteler ve iç ürünler açılır) */
export function productNutrition(engine: CostEngine, productId: string): NutritionSummary {
  const acc = new Acc(engine);
  const p = engine.product(productId);
  if (p) acc.lines(p.lines, 1 / (p.portions || 1), 0);
  return acc.result();
}

/** Ara reçetenin alerjenleri ve çıkan miktarın 100 g/ml'si (veya 1 birimi) başına besin değeri */
export function subNutrition(engine: CostEngine, subId: string): NutritionSummary & { basis: string } {
  const acc = new Acc(engine);
  const s = engine.sub(subId);
  if (s && s.yieldQty) acc.lines(s.lines, basisFactor(s.yieldUnit, 1) === 1 ? 1 / s.yieldQty : 1 / basisFactor(s.yieldUnit, s.yieldQty), 0);
  return { ...acc.result(), basis: nutritionBasis(s?.yieldUnit ?? 'g') };
}

/** Bir topping satırının alerjenleri */
export function lineAllergens(engine: CostEngine, line: RecipeLine) {
  const acc = new Acc(engine);
  acc.lines([line], 1, 0);
  return acc.result();
}

export function fmtNutrient(v: number | null | undefined, key: NutrientKey) {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  return key === 'kcal' ? `${Math.round(v).toLocaleString('tr-TR')} kcal` : `${(Math.round(v * 10) / 10).toLocaleString('tr-TR')} g`;
}
