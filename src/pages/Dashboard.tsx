import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, Box, ChefHat, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { avg, menuRows, statusOf } from '../lib/calc';
import { fmtDate, money, pct } from '../lib/format';
import { Badge, Card, FoodCostBadge, PageHeader, Stat, Tabs, tableCls } from '../components/ui';
import { C, TooltipBox, axisProps } from '../components/charts';

export default function Dashboard() {
  const data = useStore();
  const engine = useEngine();
  const [menuId, setMenuId] = useState(data.menus[0]?.id ?? '');
  const s = data.settings;
  const rows = useMemo(() => menuRows(data, engine, menuId), [data, engine, menuId]);
  const priced = rows.filter((r) => r.a.foodCostPct !== null);

  const avgFc = avg(priced.map((r) => r.a.foodCostPct));
  const weighted = useMemo(() => {
    const c = priced.reduce((a, r) => a + r.a.cost, 0);
    const p = priced.reduce((a, r) => a + (r.a.netPrice ?? 0), 0);
    return p ? (c / p) * 100 : null;
  }, [priced]);
  const problems = rows.filter((r) => r.a.status === 'bad' || r.a.status === 'loss');
  const noPrice = rows.filter((r) => r.a.status === 'none');

  const byCat = useMemo(() => {
    const m = new Map<string, { name: string; fc: number[]; n: number }>();
    rows.forEach((r) => {
      const x = m.get(r.categoryId) ?? { name: r.categoryName, fc: [], n: 0 };
      x.n++;
      if (r.a.foodCostPct !== null) x.fc.push(r.a.foodCostPct);
      m.set(r.categoryId, x);
    });
    return [...m.values()].map((x) => ({ name: x.name, fc: avg(x.fc) ?? 0, margin: 100 - (avg(x.fc) ?? 0), n: x.n }));
  }, [rows]);

  const hist = useMemo(() => {
    const bins = [0, 10, 15, 20, 25, 30, 35, 40, 50, 1000];
    return bins.slice(0, -1).map((b, i) => {
      const hi = bins[i + 1];
      const items = priced.filter((r) => r.a.foodCostPct! >= b && r.a.foodCostPct! < hi);
      return { label: hi >= 1000 ? `%${b}+` : `%${b}–${hi}`, n: items.length, names: items.map((r) => r.product?.name ?? '') };
    });
  }, [priced]);

  const priceChanges = useMemo(() => data.ingredients
    .filter((i) => i.priceHistory.length > 1)
    .map((i) => {
      const h = i.priceHistory;
      const a = h[h.length - 2].price, b = h[h.length - 1].price;
      return { ing: i, from: a, to: b, pct: a ? ((b - a) / a) * 100 : 0, date: h[h.length - 1].date };
    })
    .sort((x, y) => y.date.localeCompare(x.date) || Math.abs(y.pct) - Math.abs(x.pct))
    .slice(0, 8), [data.ingredients]);

  const worst = [...priced].sort((a, b) => b.a.foodCostPct! - a.a.foodCostPct!).slice(0, 8);
  const best = [...priced].sort((a, b) => (b.a.profit ?? 0) - (a.a.profit ?? 0)).slice(0, 8);

  return (
    <div>
      <PageHeader
        title="Genel Bakış"
        subtitle={`Hedef food cost %${s.targetFoodCostPct} · Uyarı eşiği %${s.warningFoodCostPct} · Tavsiye çarpanı ×${s.recommendedMultiplier}`}
        actions={<Tabs value={menuId} onChange={setMenuId} items={data.menus.map((m) => ({ value: m.id, label: m.name }))} />}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Ortalama kâr oranı" value={pct(avgFc === null ? null : 100 - avgFc)} hint={`Ortalama food cost ${pct(avgFc)}`} tone={avgFc !== null ? (statusOf(avgFc, s) === 'good' ? 'good' : 'warn') : 'default'} icon={<Wallet className="h-4 w-4" />} />
        <Stat label="Ağırlıklı food cost" value={pct(weighted)} hint="Σ maliyet / Σ satış fiyatı" icon={<TrendingUp className="h-4 w-4" />} />
        <Stat label="Menüdeki ürün" value={rows.length} hint={`${data.products.filter((p) => !p.archived).length} aktif reçete · ${data.products.filter((p) => p.archived).length} pasif`} icon={<ChefHat className="h-4 w-4" />} />
        <Stat label="Dikkat gereken" value={problems.length} tone={problems.length ? 'bad' : 'good'} hint={`Food cost %${s.warningFoodCostPct} üstü veya zarar`} icon={<AlertTriangle className="h-4 w-4" />} />
        <Stat label="Fiyatı eksik" value={noPrice.length} tone={noPrice.length ? 'warn' : 'good'} hint={`${data.ingredients.length} hammadde kayıtlı`} icon={<Box className="h-4 w-4" />} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Kategori bazında ortalama food cost">
          <div style={{ height: Math.max(220, byCat.length * 34) }}>
            <ResponsiveContainer>
              <BarChart data={byCat} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }} barCategoryGap={6}>
                <CartesianGrid horizontal={false} stroke={C.grid} />
                <XAxis type="number" {...axisProps} tickFormatter={(v) => `%${v}`} domain={[0, (max: number) => Math.max(40, Math.ceil(max / 5) * 5)]} />
                <YAxis type="category" dataKey="name" {...axisProps} width={110} />
                <ReferenceLine x={s.targetFoodCostPct} stroke={C.text} strokeDasharray="4 4" label={{ value: `Hedef %${s.targetFoodCostPct}`, position: 'top', fill: C.text, fontSize: 11 }} />
                <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, payload }) => active && payload?.[0] ? (
                  <TooltipBox title={payload[0].payload.name} rows={[
                    { label: 'Ortalama food cost', value: pct(payload[0].payload.fc) },
                    { label: 'Kâr oranı', value: pct(payload[0].payload.margin) },
                    { label: 'Ürün sayısı', value: payload[0].payload.n },
                  ]} />) : null} />
                <Bar isAnimationActive={false} dataKey="fc" fill={C.s1} radius={[0, 4, 4, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Food cost dağılımı (ürün sayısı)">
          <div className="h-[260px]">
            <ResponsiveContainer>
              <BarChart data={hist} margin={{ left: -16, right: 8, top: 8, bottom: 4 }} barCategoryGap={2}>
                <CartesianGrid vertical={false} stroke={C.grid} />
                <XAxis dataKey="label" {...axisProps} interval={0} fontSize={10} />
                <YAxis allowDecimals={false} {...axisProps} />
                <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, payload }) => active && payload?.[0] ? (
                  <TooltipBox title={`Food cost ${payload[0].payload.label}`} rows={[
                    { label: 'Ürün', value: payload[0].payload.n },
                    ...payload[0].payload.names.slice(0, 6).map((n: string) => ({ label: n, value: '' })),
                  ]} />) : null} />
                <Bar isAnimationActive={false} dataKey="n" fill={C.s1} radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><TrendingDown className="h-4 w-4 text-rose-500" /> En yüksek food cost</span>} padded={false}>
          <ProductTable rows={worst.map((r) => ({ id: r.product?.id, name: r.product?.name, cat: r.categoryName, cost: r.a.cost, price: r.a.price, fc: r.a.foodCostPct, status: r.a.status, extra: money(r.a.recommended, s.currency, 0) }))} extraLabel="Tavsiye" />
        </Card>
        <Card title={<span className="flex items-center gap-2"><TrendingUp className="h-4 w-4 text-emerald-500" /> Porsiyon başı en çok kazandıranlar</span>} padded={false}>
          <ProductTable rows={best.map((r) => ({ id: r.product?.id, name: r.product?.name, cat: r.categoryName, cost: r.a.cost, price: r.a.price, fc: r.a.foodCostPct, status: r.a.status, extra: money(r.a.profit, s.currency) }))} extraLabel="Brüt kâr" />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Son hammadde fiyat değişiklikleri" padded={false}>
          {priceChanges.length ? (
            <table className={tableCls}>
              <tbody>
                {priceChanges.map((c) => (
                  <tr key={c.ing.id}>
                    <td><Link to={`/hammaddeler?id=${c.ing.id}`} className="font-medium hover:underline">{c.ing.name}</Link><p className="text-xs text-slate-500">{fmtDate(c.date)}</p></td>
                    <td className="text-right tabular-nums text-slate-500">{money(c.from)} → <span className="text-slate-900 dark:text-white">{money(c.to)}</span></td>
                    <td className="text-right"><Badge tone={c.pct > 0 ? 'red' : 'green'}>{c.pct > 0 ? '▲' : '▼'} {pct(Math.abs(c.pct))}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="p-6 text-center text-sm text-slate-500">Henüz fiyat değişikliği yok. Hammaddeler sayfasından fiyat güncellediğinizde burada görünür ve geçmişi saklanır.</p>}
        </Card>
        <Card title="Fiyatı girilmemiş ürünler" padded={false}>
          {noPrice.length ? (
            <table className={tableCls}><tbody>
              {noPrice.map((r) => (
                <tr key={r.categoryId + r.item.productId}>
                  <td><Link to={`/urunler/${r.product?.id}`} className="font-medium hover:underline">{r.product?.name}</Link><p className="text-xs text-slate-500">{r.categoryName}</p></td>
                  <td className="text-right tabular-nums">{money(r.a.cost)}</td>
                  <td className="text-right text-xs text-slate-500">Tavsiye {money(r.a.recommended, s.currency, 0)}</td>
                </tr>
              ))}
            </tbody></table>
          ) : <p className="p-6 text-center text-sm text-slate-500">Tüm ürünlerin fiyatı girilmiş.</p>}
        </Card>
      </div>
    </div>
  );
}

function ProductTable({ rows, extraLabel }: { rows: { id?: string; name?: string; cat: string; cost: number; price: number | null; fc: number | null; status: ReturnType<typeof statusOf>; extra: string }[]; extraLabel: string }) {
  return (
    <table className={tableCls}>
      <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
        <th className="px-3 py-2">Ürün</th><th className="px-3 py-2 text-right">Maliyet</th><th className="px-3 py-2 text-right">Satış</th><th className="px-3 py-2 text-right">FC</th><th className="px-3 py-2 text-right">{extraLabel}</th>
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id + r.cat}>
            <td><Link to={`/urunler/${r.id}`} className="font-medium hover:underline">{r.name}</Link><p className="text-xs text-slate-500">{r.cat}</p></td>
            <td className="text-right tabular-nums">{money(r.cost)}</td>
            <td className="text-right tabular-nums">{money(r.price, '₺', 0)}</td>
            <td className="text-right"><FoodCostBadge fc={r.fc} status={r.status} /></td>
            <td className="text-right tabular-nums">{r.extra}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
