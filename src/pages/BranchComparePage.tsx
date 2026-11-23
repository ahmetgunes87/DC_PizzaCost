import { useEffect, useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { api, type BranchCompare } from '../lib/api';
import { money, pct, today } from '../lib/format';
import { exportSheetsXlsx } from '../lib/excel';
import { Badge, Button, Card, EmptyState, Input, PageHeader, Stat, tableCls, useToast } from '../components/ui';

const monthStart = () => `${today().slice(0, 8)}01`;

/** Merkez paneli: şubeleri aynı dönemde yan yana karşılaştırır */
export default function BranchComparePage() {
  const engine = useEngine();
  const ingredients = useStore((s) => s.ingredients);
  const target = useStore((s) => s.settings.targetFoodCostPct);
  const toast = useToast();
  const [range, setRange] = useState({ from: monthStart(), to: today() });
  const [data, setData] = useState<BranchCompare[] | null>(null);
  useEffect(() => { setData(null); api.compareBranches(range.from, range.to).then(setData).catch((e) => { toast((e as Error).message, 'err'); setData([]); }); }, [range, toast]);

  const pkg = useMemo(() => new Map(ingredients.map((i) => [i.id, i.packageSize || 1])), [ingredients]);
  const rows = useMemo(() => (data ?? []).map((b) => {
    const val = (id: string, q: number) => q * engine.ingredientUnitCost(id);
    const waste = b.ingredients.reduce((a, x) => a + val(x.ingredientId, x.waste), 0);
    const loss = b.ingredients.reduce((a, x) => a + val(x.ingredientId, x.loss), 0);
    const purchases = b.ingredients.reduce((a, x) => a + x.purchaseUnits / (pkg.get(x.ingredientId) ?? 1), 0);
    const transfer = b.ingredients.reduce((a, x) => a + val(x.ingredientId, x.transfer), 0);
    const fc = b.revenue > 0 ? (b.cost / b.revenue) * 100 : null;
    const lossPct = b.revenue > 0 ? ((waste + loss) / b.revenue) * 100 : null;
    return { ...b, waste, loss, purchases, transfer, fc, lossPct, perDay: b.days ? b.revenue / b.days : null };
  }), [data, engine, pkg]);
  const total = rows.reduce((a, r) => ({ revenue: a.revenue + r.revenue, cost: a.cost + r.cost, waste: a.waste + r.waste, loss: a.loss + r.loss, purchases: a.purchases + r.purchases }), { revenue: 0, cost: 0, waste: 0, loss: 0, purchases: 0 });
  const withSales = rows.filter((r) => r.fc !== null);
  const best = (k: 'fc' | 'lossPct') => (withSales.length > 1 ? withSales.reduce((a, r) => ((r[k] ?? Infinity) < (a[k] ?? Infinity) ? r : a)).branchId : null);
  const worst = (k: 'fc' | 'lossPct') => (withSales.length > 1 ? withSales.reduce((a, r) => ((r[k] ?? -Infinity) > (a[k] ?? -Infinity) ? r : a)).branchId : null);
  const mark = (id: string, k: 'fc' | 'lossPct') => (id === best(k) ? 'text-emerald-600 font-semibold' : id === worst(k) ? 'text-rose-600 font-semibold' : '');

  const exportX = () => exportSheetsXlsx(`sube-karsilastirma-${range.from}_${range.to}`, [{
    name: 'Şubeler', rows: rows.map((r) => ({
      Şube: r.name, Ciro: Math.round(r.revenue), 'Satış maliyeti': Math.round(r.cost), 'Food cost %': r.fc === null ? '' : Math.round(r.fc * 10) / 10,
      'Fire ₺': Math.round(r.waste), 'Açıklanamayan kayıp ₺': Math.round(r.loss), 'Kayıp / ciro %': r.lossPct === null ? '' : Math.round(r.lossPct * 10) / 10,
      'Alış ₺ (KDV hariç)': Math.round(r.purchases), 'Transfer net ₺': Math.round(r.transfer), 'Satış günü': r.days, 'Sayım': r.counts,
    })),
  }]);

  return (
    <div>
      <PageHeader title="Şube Karşılaştırma" subtitle="Seçilen dönemde şubelerin cirosu, food cost'u, firesi, açıklanamayan kaybı ve alışları. Fire ve kayıp güncel birim maliyetle değerlenir."
        actions={<>
          <Input keepEnabled type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="w-40" />
          <Input keepEnabled type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="w-40" />
          <Button keepEnabled onClick={exportX} disabled={!rows.length}>Excel</Button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Toplam ciro" value={money(total.revenue, '₺', 0)} />
        <Stat label="Toplam food cost" value={total.revenue ? pct((total.cost / total.revenue) * 100) : '—'} tone={total.revenue && (total.cost / total.revenue) * 100 > target ? 'warn' : 'good'} hint={`Hedef %${target}`} />
        <Stat label="Fire + açıklanamayan kayıp" value={money(total.waste + total.loss, '₺', 0)} tone={total.waste + total.loss > 0 ? 'warn' : 'default'} />
        <Stat label="Alış (KDV hariç)" value={money(total.purchases, '₺', 0)} />
      </div>
      <Card padded={false}>
        {data === null ? <p className="p-6 text-sm text-slate-500">Yükleniyor…</p> : rows.length ? (
          <div className="overflow-x-auto">
            <table className={clsx(tableCls, 'min-w-[1000px]')}>
              <thead><tr className="text-right text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2 text-left">Şube</th><th className="px-3 py-2">Ciro</th><th className="px-3 py-2">Günlük ort.</th><th className="px-3 py-2">Food cost</th>
                <th className="px-3 py-2">Fire</th><th className="px-3 py-2">Açıklanamayan</th><th className="px-3 py-2">Kayıp / ciro</th><th className="px-3 py-2">Alış</th><th className="px-3 py-2">Transfer</th><th className="px-3 py-2">Sayım</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.branchId} className="text-right tabular-nums">
                    <td className="text-left font-medium">{r.name}{!r.active && <Badge className="ml-2">Pasif</Badge>}</td>
                    <td>{money(r.revenue, '₺', 0)}</td>
                    <td className="text-slate-500">{r.perDay === null ? '—' : money(r.perDay, '₺', 0)}</td>
                    <td className={mark(r.branchId, 'fc')}>{r.fc === null ? '—' : pct(r.fc)}</td>
                    <td>{money(r.waste, '₺', 0)}</td>
                    <td className={r.loss > 0 ? 'text-rose-600' : ''}>{money(r.loss, '₺', 0)}</td>
                    <td className={mark(r.branchId, 'lossPct')}>{r.lossPct === null ? '—' : pct(r.lossPct)}</td>
                    <td>{money(r.purchases, '₺', 0)}</td>
                    <td className={r.transfer < 0 ? 'text-slate-500' : ''}>{r.transfer ? `${r.transfer > 0 ? '+' : ''}${money(r.transfer, '₺', 0)}` : '—'}</td>
                    <td>{r.counts || <span className="text-amber-600" title="Dönemde sayım yok: açıklanamayan kayıp ölçülemez">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="Şube yok" />}
        <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">
          Yeşil en iyi, kırmızı en kötü şube. Açıklanamayan kayıp yalnızca dönem içinde sayım yapılan kalemlerde ölçülür (sayım farkı). Transfer: gelen + / giden −.
        </p>
      </Card>
    </div>
  );
}
