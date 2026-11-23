import { clsx } from 'clsx';
import { AlertTriangle, Wheat } from 'lucide-react';
import { ALLERGENS, ALLERGEN_LABEL, NUTRIENTS, fmtNutrient, nutritionBasis, type NutritionSummary } from '../lib/nutrition';
import type { Ingredient, Nutrition } from '../types';
import { Badge, NumInput, useReadOnly } from './ui';

/** Hammaddenin alerjen seçimi: 14 alerjen düğmesi + "alerjen yok" */
export function AllergenEditor({ value, onChange }: { value: string[] | null | undefined; onChange: (v: string[] | null) => void }) {
  const ro = useReadOnly();
  const set = new Set(value ?? []);
  const known = Array.isArray(value);
  const toggle = (id: string) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id); else n.add(id);
    onChange([...n]);
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {ALLERGENS.map((a) => (
          <button key={a.id} type="button" disabled={ro} title={a.hint || a.label} onClick={() => toggle(a.id)}
            className={clsx('rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition disabled:cursor-default',
              set.has(a.id) ? 'bg-amber-100 text-amber-900 ring-amber-300 dark:bg-amber-900/40 dark:text-amber-200 dark:ring-amber-700'
                : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}>
            {a.label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-3 text-xs">
        {known ? (
          set.size ? <span className="text-slate-500">{set.size} alerjen işaretli</span> : <Badge tone="green">Alerjen içermiyor</Badge>
        ) : <Badge tone="amber">Bilgi girilmedi</Badge>}
        {!ro && !set.size && !known && <button type="button" className="text-brand-700 hover:underline" onClick={() => onChange([])}>Alerjen içermiyor olarak işaretle</button>}
        {!ro && known && <button type="button" className="text-slate-500 hover:underline" onClick={() => onChange(null)}>Bilgiyi temizle</button>}
      </div>
    </div>
  );
}

/** 100 g/ml (veya 1 birim) başına besin değeri girişi */
export function NutritionEditor({ ing, onChange, compact }: { ing: Pick<Ingredient, 'unit' | 'nutrition'>; onChange: (v: Nutrition | null) => void; compact?: boolean }) {
  const n = ing.nutrition ?? { kcal: null, protein: null, fat: null, carbs: null };
  const set = (k: keyof Nutrition, v: number | null) => {
    const next = { ...n, [k]: v };
    onChange(Object.values(next).every((x) => x === null) ? null : next);
  };
  if (compact) {
    return <>{NUTRIENTS.map((x) => <td key={x.key} className="w-20"><NumInput compact allowEmpty digits={1} value={n[x.key]} onChange={(v) => set(x.key, v)} /></td>)}</>;
  }
  return (
    <div>
      <div className="grid grid-cols-4 gap-2">
        {NUTRIENTS.map((x) => (
          <label key={x.key} className="block">
            <span className="mb-1 block text-xs text-slate-500">{x.label} ({x.unit})</span>
            <NumInput compact allowEmpty digits={1} value={n[x.key]} onChange={(v) => set(x.key, v)} />
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500">{nutritionBasis(ing.unit)} başına</p>
    </div>
  );
}

/** Alerjen rozetleri (ürün / ara reçete / menü) */
export function AllergenBadges({ ids, unknown, className, empty = true }: { ids: string[]; unknown?: number; className?: string; empty?: boolean }) {
  return (
    <span className={clsx('inline-flex flex-wrap items-center gap-1', className)}>
      {ids.map((a) => <Badge key={a} tone="amber">{ALLERGEN_LABEL[a] ?? a}</Badge>)}
      {!ids.length && empty && !unknown && <Badge tone="green">Alerjen yok</Badge>}
      {!!unknown && <span title="Bazı hammaddelerin alerjen bilgisi girilmemiş; liste eksik olabilir"><Badge tone="slate">{unknown} hammaddede bilgi yok</Badge></span>}
    </span>
  );
}

/** Ürün / ara reçete sayfasında alerjen ve besin değeri kartı içeriği */
export function NutritionPanel({ s, basis }: { s: NutritionSummary; basis: string }) {
  const complete = !s.missingNutrition.length;
  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-500"><Wheat className="h-3.5 w-3.5" /> Alerjenler</p>
        <AllergenBadges ids={s.allergens} unknown={s.unknownAllergens.length} />
      </div>
      <div>
        <p className="mb-1.5 text-xs font-medium text-slate-500">Besin değeri ({basis})</p>
        <div className="grid grid-cols-4 gap-2">
          {NUTRIENTS.map((x) => (
            <div key={x.key} className="rounded-lg bg-slate-50 px-2 py-1.5 text-center dark:bg-slate-800/60">
              <p className="text-[11px] text-slate-500">{x.label}</p>
              <p className="font-semibold tabular-nums">{s.ingredients && s.missingNutrition.length < s.ingredients ? fmtNutrient(s.nutrition[x.key], x.key) : '—'}</p>
            </div>
          ))}
        </div>
      </div>
      {(!complete || s.unknownAllergens.length > 0) && (
        <p className="flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {s.unknownAllergens.length > 0 && <>Alerjen bilgisi eksik: {s.unknownAllergens.slice(0, 6).join(', ')}{s.unknownAllergens.length > 6 ? ` +${s.unknownAllergens.length - 6}` : ''}. </>}
            {!complete && <>Besin değeri eksik: {s.missingNutrition.slice(0, 6).join(', ')}{s.missingNutrition.length > 6 ? ` +${s.missingNutrition.length - 6}` : ''} (toplama dahil edilmedi).</>}
          </span>
        </p>
      )}
    </div>
  );
}
