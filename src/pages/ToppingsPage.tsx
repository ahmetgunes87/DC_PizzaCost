import { useState } from 'react';
import { Plus, Repeat, Trash2, Wand2 } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { analyze, avg, roundUp } from '../lib/calc';
import { money, pct } from '../lib/format';
import { RefPicker } from '../components/LineEditor';
import { Button, Card, FoodCostBadge, IconButton, NumInput, PageHeader, Stat, TextInlineEdit, tableCls, useToast } from '../components/ui';

export default function ToppingsPage() {
  const toppings = useStore((s) => s.toppings);
  const s = useStore((x) => x.settings);
  const engine = useEngine();
  const st = useStore.getState();
  const toast = useToast();
  const [pick, setPick] = useState<string | null>(null);

  const rows = toppings.map((t) => {
    const cost = engine.lineCost(t.line);
    return { t, cost, a: analyze(cost, t.price, s, { multiplier: s.toppingMultiplier }) };
  });
  const under = rows.filter((r) => r.a.price !== null && r.a.price < r.a.recommended);

  return (
    <div>
      <PageHeader title="Toppingler" subtitle={`Ekstra malzeme fiyatları · tavsiye fiyat = maliyet × ${s.toppingMultiplier}`}
        actions={<>
          <Button icon={<Wand2 className="h-4 w-4" />} disabled={!under.length} onClick={() => {
            under.forEach((r) => st.updateTopping(r.t.id, { price: roundUp(r.a.recommended, s.roundTo) }));
            toast(`${under.length} topping tavsiye fiyata yükseltildi — kalıcı olması için Kaydet ile onaylayın`);
          }}>Tavsiyenin altındakileri yükselt ({under.length})</Button>
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setPick(st.addTopping())}>Yeni topping</Button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Topping sayısı" value={rows.length} />
        <Stat label="Ortalama food cost" value={pct(avg(rows.map((r) => r.a.foodCostPct)))} />
        <Stat label="Tavsiyenin altında" value={under.length} tone={under.length ? 'warn' : 'good'} />
        <Stat label="Zararına satılan" value={rows.filter((r) => r.a.status === 'loss').length} tone={rows.some((r) => r.a.status === 'loss') ? 'bad' : 'good'} />
      </div>
      <Card padded={false}>
        <div className="overflow-x-auto"><table className={tableCls}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">Topping</th><th className="px-3 py-2">Kalem</th><th className="w-36 px-3 py-2 text-right">Gramaj</th>
            <th className="px-3 py-2 text-right">Maliyet</th><th className="px-3 py-2 text-right">Tavsiye</th><th className="w-36 px-3 py-2 text-right">Satış fiyatı</th>
            <th className="px-3 py-2 text-right">Food cost</th><th className="px-3 py-2 text-right">Kâr</th><th className="w-20"></th>
          </tr></thead>
          <tbody>
            {rows.map(({ t, cost, a }) => (
              <tr key={t.id}>
                <td className="w-48"><TextInlineEdit value={t.name} onChange={(v) => st.updateTopping(t.id, { name: v })} className="font-medium" /></td>
                <td className="text-slate-500">{engine.lineRefName(t.line)}</td>
                <td><NumInput compact value={t.line.qty} digits={3} suffix={engine.lineUnit(t.line)} onChange={(v) => st.updateTopping(t.id, { line: { ...t.line, qty: v ?? 0 } })} /></td>
                <td className="text-right tabular-nums">{money(cost)}</td>
                <td className="text-right tabular-nums text-slate-500">{money(a.recommended, s.currency, 0)}</td>
                <td><NumInput compact allowEmpty value={t.price} suffix="₺" onChange={(v) => st.updateTopping(t.id, { price: v })} /></td>
                <td className="text-right"><FoodCostBadge fc={a.foodCostPct} status={a.status} /></td>
                <td className="text-right tabular-nums">{money(a.profit)}</td>
                <td><div className="flex justify-end">
                  <IconButton title="Kalemi değiştir" onClick={() => setPick(t.id)}><Repeat className="h-3.5 w-3.5" /></IconButton>
                  <IconButton title="Sil" className="hover:text-rose-600" onClick={() => st.deleteTopping(t.id)}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </Card>
      <RefPicker open={!!pick} onClose={() => setPick(null)} engine={engine} allowFixed={false} onPick={(r) => {
        const t = useStore.getState().toppings.find((x) => x.id === pick);
        if (t) st.updateTopping(t.id, { line: { ...t.line, type: r.type, refId: r.refId, label: r.name }, ...(t.name === 'Yeni Topping' ? { name: r.name } : {}) });
        setPick(null);
      }} />
    </div>
  );
}
