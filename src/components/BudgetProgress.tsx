import { clsx } from 'clsx';
import type { BudgetProgress } from '../lib/api';
import { money, pct } from '../lib/format';

/** Hedefe göre ilerleme çubuğu: gerçekleşen (dolu) + ay sonu tahmini (çizgi) */
function Bar({ value, forecast, target, invert }: { value: number; forecast: number | null; target: number; invert?: boolean }) {
  const max = Math.max(target, forecast ?? 0, value) * 1.1 || 1;
  const w = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  const bad = forecast !== null && (invert ? forecast > target : forecast < target);
  return (
    <div className="relative mt-1.5 h-2.5 rounded-full bg-slate-100 dark:bg-slate-800">
      <div className={clsx('absolute inset-y-0 left-0 rounded-full', bad ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: w(value) }} />
      {forecast !== null && <div className="absolute inset-y-0 rounded-full border-r-2 border-dashed border-slate-400" style={{ width: w(forecast) }} title="Ay sonu tahmini" />}
      <div className="absolute -inset-y-1 w-0.5 rounded bg-slate-900 dark:bg-white" style={{ left: w(target) }} title="Hedef" />
    </div>
  );
}

/** Bu ayın hedeflere göre durumu (Genel Bakış ve Bütçe sayfası) */
export function BudgetSummary({ p, compact }: { p: BudgetProgress; compact?: boolean }) {
  const t = p.target;
  const f = p.forecast;
  const rows: { label: string; node: React.ReactNode }[] = [];
  if (t?.revenue) rows.push({
    label: 'Ciro',
    node: <>
      <p className="flex justify-between text-sm"><span><b className="tabular-nums">{money(p.actual.revenue, '₺', 0)}</b> <span className="text-slate-500">/ {money(t.revenue, '₺', 0)}</span></span>
        {f && <span className={clsx('text-xs', f.revenue < t.revenue ? 'text-amber-600' : 'text-emerald-600')}>tahmin {money(f.revenue, '₺', 0)}</span>}</p>
      <Bar value={p.actual.revenue} forecast={f?.revenue ?? null} target={t.revenue} />
    </>,
  });
  if (t?.foodCostPct) rows.push({
    label: 'Food cost',
    node: <p className="text-sm">
      {p.actual.foodCostPct === null ? <span className="text-slate-500">Bu ay satış yok</span> : <>
        Bu gidişle ay sonu <b className={clsx('tabular-nums', p.actual.foodCostPct > t.foodCostPct ? 'text-rose-600' : 'text-emerald-600')}>{pct(p.actual.foodCostPct)}</b>, hedef {pct(t.foodCostPct)}
      </>}
    </p>,
  });
  if (t?.purchases) rows.push({
    label: 'Satın alma',
    node: <>
      <p className="flex justify-between text-sm"><span><b className="tabular-nums">{money(p.actual.purchases, '₺', 0)}</b> <span className="text-slate-500">/ {money(t.purchases, '₺', 0)}</span></span>
        {f && <span className={clsx('text-xs', f.purchases > t.purchases ? 'text-amber-600' : 'text-emerald-600')}>tahmin {money(f.purchases, '₺', 0)}</span>}</p>
      <Bar value={p.actual.purchases} forecast={f?.purchases ?? null} target={t.purchases} invert />
    </>,
  });
  if (!rows.length) return <p className="text-sm text-slate-500">Bu ay için hedef girilmemiş.</p>;
  return (
    <div className={clsx('grid gap-4', !compact && 'sm:grid-cols-3')}>
      {rows.map((r) => <div key={r.label}><p className="text-xs font-medium uppercase tracking-wide text-slate-500">{r.label}</p>{r.node}</div>)}
      <p className={clsx('text-xs text-slate-500', !compact && 'sm:col-span-3')}>{p.elapsed}/{p.daysInMonth} gün · {p.salesDays} gün satış girişi. Tahmin, geçen günlerin ortalamasıyla ayın tamamına oranlanır.</p>
    </div>
  );
}
