import type { ReactNode } from 'react';

export const C = {
  s1: 'var(--series-1)',
  s2: 'var(--series-2)',
  s3: 'var(--series-3)',
  muted: 'var(--series-muted)',
  grid: 'var(--chart-grid)',
  text: 'var(--chart-text)',
  surface: 'var(--chart-surface)',
};

export const axisProps = {
  stroke: C.grid,
  tick: { fill: C.text, fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

export function TooltipBox({ title, rows }: { title?: ReactNode; rows: { label: ReactNode; value: ReactNode; swatch?: string }[] }) {
  return (
    <div className="rounded-lg bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700">
      {title && <p className="mb-1 font-semibold text-slate-800 dark:text-slate-100">{title}</p>}
      {rows.map((r, i) => (
        <div key={i} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            {r.swatch && <span className="inline-block h-2 w-2 rounded-sm" style={{ background: r.swatch }} />}
            {r.label}
          </span>
          <span className="font-medium tabular-nums text-slate-800 dark:text-slate-100">{r.value}</span>
        </div>
      ))}
    </div>
  );
}
