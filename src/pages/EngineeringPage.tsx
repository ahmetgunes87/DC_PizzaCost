import { useMemo, useState } from 'react';
import { useBranchMenuId } from '../lib/branch';
import { Link } from 'react-router-dom';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { useEngine, useStore } from '../store';
import { useCan } from '../lib/auth';
import { menuRows } from '../lib/calc';
import { money, pct } from '../lib/format';
import { Badge, Card, EmptyState, NumInput, PageHeader, Select, Stat, tableCls } from '../components/ui';
import { C, TooltipBox, axisProps } from '../components/charts';

type Cls = 'star' | 'plow' | 'puzzle' | 'dog';
const META: Record<Cls, { label: string; color: string; tone: 'blue' | 'brand' | 'green' | 'slate'; advice: string }> = {
  star: { label: 'Yıldız', color: C.s1, tone: 'blue', advice: 'Çok satıyor, çok kazandırıyor. Kaliteyi koruyun, menüde öne çıkarın.' },
  plow: { label: 'Beygir', color: C.s2, tone: 'brand', advice: 'Çok satıyor ama kârı düşük. Porsiyonu veya maliyeti optimize edin, küçük zam deneyin.' },
  puzzle: { label: 'Bilmece', color: C.s3, tone: 'green', advice: 'Kârlı ama az satıyor. Menüde görünürlüğünü artırın, personel önersin.' },
  dog: { label: 'Zayıf', color: C.muted, tone: 'slate', advice: 'Az satıyor, az kazandırıyor. Yeniden tasarlayın veya menüden çıkarmayı düşünün.' },
};

export default function EngineeringPage() {
  const canSettings = useCan('settings');
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const branchMenu = useBranchMenuId(data.menus);
  const [menuSel, setMenuId] = useState<string | null>(null);
  // varsayılan: seçili şubenin menüsü (şube değişince sayfa yeniden açılır)
  const menuId = menuSel && data.menus.some((m) => m.id === menuSel) ? menuSel : branchMenu;
  const [cat, setCat] = useState('');
  const sales = data.sales[menuId] ?? {};
  const menu = data.menus.find((m) => m.id === menuId);

  const rows = useMemo(() => menuRows(data, engine, menuId).filter((r) => r.product && r.a.price && (!cat || r.categoryId === cat)), [data, engine, menuId, cat]);
  const analysis = useMemo(() => {
    const withQty = rows.map((r) => ({ r, qty: sales[r.item.productId] ?? 0, cm: r.a.profit ?? 0 }));
    const totalQty = withQty.reduce((a, x) => a + x.qty, 0);
    const n = withQty.length || 1;
    const popThreshold = (1 / n) * 0.7 * 100; // Kasavana & Smith: beklenen payın %70'i
    const avgCm = totalQty ? withQty.reduce((a, x) => a + x.cm * x.qty, 0) / totalQty : 0;
    const items = withQty.map((x) => {
      const share = totalQty ? (x.qty / totalQty) * 100 : 0;
      const hiPop = share >= popThreshold;
      const hiCm = x.cm >= avgCm;
      const cls: Cls = hiPop && hiCm ? 'star' : hiPop ? 'plow' : hiCm ? 'puzzle' : 'dog';
      return { ...x, share, cls, revenue: (x.r.a.netPrice ?? 0) * x.qty, profitTotal: x.cm * x.qty };
    });
    return { items, totalQty, popThreshold, avgCm };
  }, [rows, sales]);

  const hasSales = analysis.totalQty > 0;
  const revenue = analysis.items.reduce((a, x) => a + x.revenue, 0);
  const profit = analysis.items.reduce((a, x) => a + x.profitTotal, 0);

  return (
    <div>
      <PageHeader title="Menü Mühendisliği" subtitle="Aylık satış adetlerini girin; ürünler popülerlik ve porsiyon başı kâra göre dört gruba ayrılır (Kasavana & Smith yöntemi)."
        actions={<>
          <Select value={menuId} onChange={(e) => { setMenuId(e.target.value); setCat(''); }} className="w-40">{data.menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
          <Select value={cat} onChange={(e) => setCat(e.target.value)} className="w-44"><option value="">Tüm kategoriler</option>{menu?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        </>} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Aylık satış" value={`${analysis.totalQty.toLocaleString('tr-TR')} adet`} />
        <Stat label="Aylık net ciro" value={money(revenue, data.settings.currency, 0)} />
        <Stat label="Aylık brüt kâr" value={money(profit, data.settings.currency, 0)} hint={revenue ? `Food cost ${pct((1 - profit / revenue) * 100)}` : undefined} />
        <Stat label="Ağırlıklı ort. porsiyon kârı" value={money(analysis.avgCm)} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Popülerlik × kârlılık">
          {hasSales ? (
            <>
              <div className="h-[380px]">
                <ResponsiveContainer>
                  <ScatterChart margin={{ left: 0, right: 16, top: 8, bottom: 8 }}>
                    <CartesianGrid stroke={C.grid} />
                    <XAxis type="number" dataKey="share" name="Satış payı" {...axisProps} tickFormatter={(v) => `%${v}`} label={{ value: 'Satış payı', position: 'insideBottom', offset: -4, fill: C.text, fontSize: 11 }} />
                    <YAxis type="number" dataKey="cm" name="Porsiyon kârı" {...axisProps} tickFormatter={(v) => `${v}₺`} />
                    <ZAxis range={[90, 90]} />
                    <ReferenceLine x={analysis.popThreshold} stroke={C.text} strokeDasharray="4 4" />
                    <ReferenceLine y={analysis.avgCm} stroke={C.text} strokeDasharray="4 4" />
                    <Tooltip cursor={false} content={({ active, payload }) => {
                      const p = active && payload?.[0]?.payload;
                      return p ? <TooltipBox title={p.r.product.name} rows={[
                        { label: 'Sınıf', value: META[p.cls as Cls].label, swatch: META[p.cls as Cls].color },
                        { label: 'Aylık adet', value: p.qty }, { label: 'Satış payı', value: pct(p.share) }, { label: 'Porsiyon kârı', value: money(p.cm) },
                      ]} /> : null;
                    }} />
                    {(Object.keys(META) as Cls[]).map((k) => (
                      <Scatter isAnimationActive={false} key={k} name={META[k].label} data={analysis.items.filter((x) => x.cls === k)} fill={META[k].color} stroke={C.surface} strokeWidth={2} />
                    ))}
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300">
                {(Object.keys(META) as Cls[]).map((k) => (
                  <span key={k} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: META[k].color }} />{META[k].label} ({analysis.items.filter((x) => x.cls === k).length})</span>
                ))}
                <span className="text-slate-400">Kesikli çizgiler: popülerlik eşiği %{analysis.popThreshold.toFixed(1).replace('.', ',')} · ortalama kâr {money(analysis.avgCm)}</span>
              </div>
            </>
          ) : <EmptyState title="Satış verisi yok">Sağdaki tabloya ürünlerin aylık satış adetlerini girin (POS raporundan). Grafik otomatik oluşur.</EmptyState>}
        </Card>

        <Card title="Gruplar ve öneriler">
          <div className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(META) as Cls[]).map((k) => {
              const list = analysis.items.filter((x) => x.cls === k && hasSales);
              return (
                <div key={k} className="rounded-lg p-3 ring-1 ring-slate-200 dark:ring-slate-800">
                  <p className="flex items-center gap-2 font-semibold"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: META[k].color }} />{META[k].label} <Badge>{list.length}</Badge></p>
                  <p className="mt-1 text-xs text-slate-500">{META[k].advice}</p>
                  <div className="mt-2 flex flex-wrap gap-1">{list.slice(0, 10).map((x) => <Link key={x.r.item.productId} to={`/urunler/${x.r.item.productId}`}><Badge tone={META[k].tone}>{x.r.product?.name}</Badge></Link>)}</div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <Card className="mt-4" padded={false} title="Aylık satış adetleri">
        <div className="max-h-[60vh] overflow-auto">
          <table className={tableCls}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Ürün</th><th className="px-3 py-2">Kategori</th><th className="w-32 px-3 py-2 text-right">Aylık adet</th>
              <th className="px-3 py-2 text-right">Pay</th><th className="px-3 py-2 text-right">Porsiyon kârı</th><th className="px-3 py-2 text-right">Toplam kâr</th><th className="px-3 py-2">Sınıf</th>
            </tr></thead>
            <tbody>
              {analysis.items.map((x) => (
                <tr key={x.r.categoryId + x.r.item.productId}>
                  <td className="font-medium">{x.r.product?.name}</td>
                  <td className="text-slate-500">{x.r.categoryName}</td>
                  <td><NumInput compact disabled={!canSettings} value={x.qty} digits={0} onChange={(v) => st.setSales(menuId, x.r.item.productId, Math.max(0, Math.round(v ?? 0)))} /></td>
                  <td className="text-right tabular-nums">{hasSales ? pct(x.share) : '—'}</td>
                  <td className="text-right tabular-nums">{money(x.cm)}</td>
                  <td className="text-right tabular-nums">{money(x.profitTotal, data.settings.currency, 0)}</td>
                  <td>{hasSales && <Badge tone={META[x.cls].tone}>{META[x.cls].label}</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
