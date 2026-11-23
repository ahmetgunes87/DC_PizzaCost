import { useCallback, useEffect, useMemo, useState } from 'react';
import { Target } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { api, type Budget, type BudgetProgress } from '../lib/api';
import { useCan } from '../lib/auth';
import { useCurrentBranch } from '../lib/branch';
import { money, pct, today } from '../lib/format';
import { BudgetSummary } from '../components/BudgetProgress';
import { Card, NumInput, PageHeader, Select, tableCls, useToast } from '../components/ui';

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** Aylık hedefler (şube bazında), bu ayın ilerlemesi ve kategori bazında food cost hedefleri */
export default function BudgetPage() {
  const toast = useToast();
  const canEdit = useCan('settings');
  const branch = useCurrentBranch();
  const settings = useStore((s) => s.settings);
  const menus = useStore((s) => s.menus);
  const [year, setYear] = useState(today().slice(0, 4));
  const [rows, setRows] = useState<Map<string, Budget>>(new Map());
  const [progress, setProgress] = useState<BudgetProgress | null>(null);
  const [month, setMonth] = useState(today().slice(0, 7));

  const load = useCallback(async () => {
    try { setRows(new Map((await api.budgets(year)).map((b) => [b.month, b]))); } catch (e) { toast((e as Error).message, 'err'); }
  }, [year, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.budgetProgress(month).then(setProgress).catch((e) => toast((e as Error).message, 'err')); }, [month, toast, rows]);

  const save = async (m: string, patch: Partial<Budget>) => {
    const cur = rows.get(m) ?? { month: m, revenue: null, foodCostPct: null, purchases: null };
    const next = { ...cur, ...patch };
    setRows((r) => new Map(r).set(m, next));
    try { await api.saveBudget(next); } catch (e) { toast((e as Error).message, 'err'); void load(); }
  };

  // kategori bazında bu ayın food cost'u (satılan ürünün menü kategorisine göre)
  const catOf = useMemo(() => {
    const m = new Map<string, string>();
    const ordered = [...menus].sort((a, b) => Number(b.id === branch?.menuId) - Number(a.id === branch?.menuId));
    ordered.forEach((mn) => mn.categories.forEach((c) => c.items.forEach((it) => { if (!m.has(it.productId)) m.set(it.productId, c.name); })));
    return m;
  }, [menus, branch]);
  const categories = useMemo(() => [...new Set(menus.flatMap((m) => m.categories.map((c) => c.name)))], [menus]);
  const catActual = useMemo(() => {
    const acc = new Map<string, { revenue: number; cost: number }>();
    for (const p of progress?.products ?? []) {
      const c = catOf.get(p.productId) ?? 'Menüde değil';
      const e = acc.get(c) ?? { revenue: 0, cost: 0 };
      e.revenue += p.revenue; e.cost += p.cost;
      acc.set(c, e);
    }
    return acc;
  }, [progress, catOf]);
  const setCat = (name: string, v: number | null) => {
    const ct = { ...(settings.categoryTargets ?? {}) };
    if (v === null) delete ct[name]; else ct[name] = v;
    useStore.getState().updateSettings({ categoryTargets: ct });
  };
  const years = [Number(today().slice(0, 4)) - 1, Number(today().slice(0, 4)), Number(today().slice(0, 4)) + 1].map(String);

  return (
    <div>
      <PageHeader title="Bütçe ve Hedefler" subtitle={`Aylık ciro, food cost ve satın alma hedefleri${branch ? ` · ${branch.name}` : ''}. Hedeften sapma Genel Bakış'ta ve bildirimlerde görünür.`} />
      <Card className="mb-4" title={<span className="flex items-center gap-2"><Target className="h-4 w-4" /> {MONTHS[Number(month.slice(5)) - 1]} {month.slice(0, 4)} durumu</span>}
        actions={<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-8 rounded-lg border-0 bg-white px-2 text-sm ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700" />}>
        {progress ? <BudgetSummary p={progress} /> : <p className="text-sm text-slate-500">Yükleniyor…</p>}
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card title="Aylık hedefler" padded={false} actions={<Select keepEnabled value={year} onChange={(e) => setYear(e.target.value)} className="h-8 w-24 text-xs">{years.map((y) => <option key={y}>{y}</option>)}</Select>}>
          <table className={tableCls}>
            <thead><tr className="text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2 text-left">Ay</th><th className="w-40 px-3 py-2">Ciro hedefi</th><th className="w-28 px-3 py-2">Food cost %</th><th className="w-40 px-3 py-2">Satın alma bütçesi</th>
            </tr></thead>
            <tbody>
              {MONTHS.map((name, k) => {
                const m = `${year}-${String(k + 1).padStart(2, '0')}`;
                const b = rows.get(m);
                return (
                  <tr key={m} className={clsx(m === today().slice(0, 7) && 'bg-brand-50/50 dark:bg-brand-950/20')}>
                    <td className="font-medium"><button className="hover:underline" onClick={() => setMonth(m)}>{name}</button></td>
                    <td><NumInput compact allowEmpty digits={0} value={b?.revenue ?? null} suffix="₺" disabled={!canEdit} onChange={(v) => void save(m, { revenue: v })} /></td>
                    <td><NumInput compact allowEmpty digits={1} value={b?.foodCostPct ?? null} suffix="%" disabled={!canEdit} onChange={(v) => void save(m, { foodCostPct: v })} /></td>
                    <td><NumInput compact allowEmpty digits={0} value={b?.purchases ?? null} suffix="₺" disabled={!canEdit} onChange={(v) => void save(m, { purchases: v })} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">Hedefler seçili şube için hemen kaydedilir. Satın alma, mal girişlerinin KDV hariç paket fiyatıyla toplanır (faturalar dahil).</p>
        </Card>

        <Card title="Kategori bazında food cost" padded={false}>
          <table className={tableCls}>
            <thead><tr className="text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2 text-left">Kategori</th><th className="px-3 py-2">Bu ay ciro</th><th className="px-3 py-2">Gerçekleşen</th><th className="w-28 px-3 py-2">Hedef %</th>
            </tr></thead>
            <tbody>
              {categories.map((c) => {
                const a = catActual.get(c);
                const fc = a && a.revenue > 0 ? (a.cost / a.revenue) * 100 : null;
                const t = settings.categoryTargets?.[c] ?? null;
                const goal = t ?? settings.targetFoodCostPct;
                return (
                  <tr key={c} className="text-right tabular-nums">
                    <td className="text-left font-medium">{c}</td>
                    <td className="text-slate-500">{a ? money(a.revenue, '₺', 0) : '—'}</td>
                    <td className={clsx(fc !== null && (fc > goal ? 'text-rose-600' : 'text-emerald-600'))}>{fc === null ? '—' : pct(fc)}</td>
                    <td><NumInput compact allowEmpty digits={1} value={t} suffix="%" disabled={!canEdit} placeholder={`genel ${settings.targetFoodCostPct}`} onChange={(v) => setCat(c, v)} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">
            Boş bırakılan kategori genel hedefi (%{settings.targetFoodCostPct}) kullanır. Kategori hedefi menü sayfasındaki renklendirmeyi, tavsiye fiyatı ve food cost alarmını da etkiler. Değişiklik alttaki <b>Kaydet</b> ile onaylanır.
          </p>
        </Card>
      </div>
    </div>
  );
}
