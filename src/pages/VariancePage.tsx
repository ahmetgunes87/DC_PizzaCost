import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ClipboardCheck, Download, Info } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { api } from '../lib/api';
import { fmtStock } from '../lib/stock';
import { buildVariance, countPeriods, type VarianceLine, type VarianceSummary } from '../lib/variance';
import { exportSheetsXlsx } from '../lib/excel';
import { fmtDate, money, pct, today } from '../lib/format';
import { trIncludes } from '../lib/format';
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, SearchInput, Select, Stat, Tabs, tableCls, useToast } from '../components/ui';
import { C, TooltipBox, axisProps } from '../components/charts';
import type { VarianceRow } from '../types';

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const short = (iso: string) => { const [, m, d] = iso.split('-'); return `${d}.${m}`; };
type Show = 'counted' | 'uncounted';

export default function VariancePage() {
  const ingredients = useStore((s) => s.ingredients);
  const currency = useStore((s) => s.settings.currency);
  const toast = useToast();
  const [dates, setDates] = useState<{ date: string; items: number }[] | null>(null);
  const [sel, setSel] = useState('');           // "from|to" veya "custom"
  const [custom, setCustom] = useState({ from: daysAgo(30), to: today() });
  const [rows, setRows] = useState<VarianceRow[] | null>(null);
  const [trend, setTrend] = useState<{ label: string; from: string; to: string; s: VarianceSummary }[]>([]);
  const [show, setShow] = useState<Show>('counted');
  const [q, setQ] = useState('');

  const periods = useMemo(() => countPeriods((dates ?? []).map((d) => d.date), 12).reverse(), [dates]);
  useEffect(() => {
    api.countDates().then((d) => {
      setDates(d);
      const p = countPeriods(d.map((x) => x.date), 1)[0];
      setSel(p ? `${p[0]}|${p[1]}` : 'custom');
    }).catch((e) => { toast((e as Error).message, 'err'); setDates([]); setSel('custom'); });
  }, [toast]);

  const [from, to] = sel === 'custom' || !sel ? [custom.from, custom.to] : sel.split('|');
  const valid = !!from && !!to && from < to;

  useEffect(() => {
    if (!sel || !valid) { setRows(null); return; }
    let live = true;
    setRows(null);
    api.variance(from, to).then((r) => live && setRows(r)).catch((e) => { if (live) { toast((e as Error).message, 'err'); setRows([]); } });
    return () => { live = false; };
  }, [sel, from, to, valid, toast]);

  // dönemsel karşılaştırma: son 6 sayım dönemi
  useEffect(() => {
    const ps = countPeriods((dates ?? []).map((d) => d.date), 6);
    if (ps.length < 2) { setTrend([]); return; }
    let live = true;
    Promise.all(ps.map(([f, t]) => api.variance(f, t).then((r) => ({ label: `${short(f)}–${short(t)}`, from: f, to: t, s: buildVariance(r, ingredients) }))))
      .then((x) => live && setTrend(x)).catch(() => live && setTrend([]));
    return () => { live = false; };
  }, [dates, ingredients]);

  const sum = useMemo(() => (rows ? buildVariance(rows, ingredients) : null), [rows, ingredients]);
  const shown = (sum?.lines ?? [])
    .filter((l) => (show === 'counted' ? l.counted : !l.counted && (l.sold || l.purchased || l.wasted)))
    .filter((l) => !q || trIncludes(l.ing.name, q) || trIncludes(l.ing.group, q));
  const top = (sum?.lines ?? []).filter((l) => l.counted && l.lossValue > 0).slice(0, 10).map((l) => ({ name: l.ing.name, value: l.lossValue, pct: l.lossPct, l }));
  const uncountedUsed = (sum?.lines ?? []).filter((l) => !l.counted && l.sold > 0);
  const noOpeningCount = (sum?.lines ?? []).filter((l) => l.counted && !l.countedBefore && l.opening !== 0).length;

  const exportXlsx = () => {
    if (!sum) return;
    const q2 = (v: number, u: string) => Math.round(v * 100) / 100 + ' ' + u;
    exportSheetsXlsx(`Varyans ${from} ${to}`, [
      {
        name: 'Özet', rows: [
          { Kalem: 'Dönem', Değer: `${fmtDate(from)} – ${fmtDate(to)}` },
          { Kalem: 'Sayılan hammadde', Değer: sum.counted },
          { Kalem: 'Teorik tüketim ₺', Değer: Math.round(sum.theoretical) },
          { Kalem: 'Gerçek tüketim ₺', Değer: Math.round(sum.actual) },
          { Kalem: 'Kayıtlı fire ₺', Değer: Math.round(sum.waste) },
          { Kalem: 'Açıklanamayan kayıp ₺', Değer: Math.round(sum.loss) },
          { Kalem: 'Açıklanamayan / teorik %', Değer: sum.lossPct === null ? '' : Math.round(sum.lossPct * 10) / 10 },
        ],
      },
      {
        name: 'Hammadde varyansı',
        rows: sum.lines.filter((l) => l.counted).map((l) => ({
          Hammadde: l.ing.name, Grup: l.ing.group, Birim: l.ing.unit,
          Açılış: q2(l.opening, l.ing.unit), Giriş: q2(l.purchased, l.ing.unit), Düzeltme: q2(l.adjusted, l.ing.unit), Kapanış: q2(l.closing, l.ing.unit),
          'Gerçek tüketim': q2(l.actual, l.ing.unit), 'Teorik tüketim': q2(l.sold, l.ing.unit), Fire: q2(l.wasted, l.ing.unit),
          'Açıklanamayan': q2(l.unexplained, l.ing.unit), 'Birim değer ₺': Math.round(l.unitValue * 1e4) / 1e4,
          'Açıklanamayan ₺': Math.round(l.lossValue * 100) / 100, 'Fire ₺': Math.round(l.wasteValue * 100) / 100,
          'Teorik ₺': Math.round(l.theoreticalValue * 100) / 100, 'Kayıp / teorik %': l.lossPct === null ? '' : Math.round(l.lossPct * 10) / 10,
        })),
      },
      { name: 'Sayılmayanlar', rows: uncountedUsed.map((l) => ({ Hammadde: l.ing.name, Grup: l.ing.group, 'Teorik tüketim': q2(l.sold, l.ing.unit), 'Teorik ₺': Math.round(l.theoreticalValue * 100) / 100 })) },
      { name: 'Dönemler', rows: trend.map((t) => ({ Dönem: `${fmtDate(t.from)} – ${fmtDate(t.to)}`, 'Teorik ₺': Math.round(t.s.theoretical), 'Fire ₺': Math.round(t.s.waste), 'Açıklanamayan ₺': Math.round(t.s.loss), 'Kayıp %': t.s.lossPct === null ? '' : Math.round(t.s.lossPct * 10) / 10 })) },
    ]);
  };

  return (
    <div>
      <PageHeader title="Varyans Raporu"
        subtitle="İki sayım arasında gerçek tüketimi (açılış + giriş − kapanış) satışlardan hesaplanan teorik tüketimle karşılaştırır. Fark, kayıtlı fire ve açıklanamayan kayıp olarak ayrılır."
        actions={<>
          <Link to="/stok"><Button icon={<ClipboardCheck className="h-4 w-4" />}>Sayım gir</Button></Link>
          <Button icon={<Download className="h-4 w-4" />} disabled={!sum?.lines.length} onClick={exportXlsx}>Excel</Button>
        </>} />

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dönem" className="w-80">
            <Select value={sel} onChange={(e) => setSel(e.target.value)}>
              {periods.map(([f, t]) => <option key={f + t} value={`${f}|${t}`}>{fmtDate(f)} sayımı → {fmtDate(t)} sayımı</option>)}
              <option value="custom">Özel tarih aralığı…</option>
            </Select>
          </Field>
          {sel === 'custom' && <>
            <Field label="Açılış (gün sonu)"><Input type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field>
            <Field label="Kapanış (gün sonu)"><Input type="date" value={custom.to} max={today()} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field>
          </>}
          <p className="flex max-w-xl items-start gap-1.5 pb-1 text-xs text-slate-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            En doğru sonuç için dönemin başında ve sonunda sayım yapın; sayımı o günün satışları girildikten sonra (gün sonunda) girin.
          </p>
        </div>
        {dates && dates.length < 2 && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900">
            Varyans için en az iki sayım gerekir ({dates.length ? `şu ana kadar 1 sayım: ${fmtDate(dates[0].date)}` : 'henüz sayım yok'}). <b>Stok → Sayım gir</b> ile dönem başında ve sonunda sayım yapın.
          </p>
        )}
      </Card>

      {!valid ? <EmptyState title="Geçerli bir dönem seçin">Kapanış tarihi açılıştan sonra olmalı.</EmptyState>
        : !sum ? <p className="p-8 text-center text-sm text-slate-500">Hesaplanıyor…</p> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Teorik tüketim" value={money(sum.theoretical, currency, 0)} hint="Satışlardan reçeteyle" />
            <Stat label="Gerçek tüketim" value={money(sum.actual, currency, 0)} hint="Açılış + giriş − kapanış" />
            <Stat label="Kayıtlı fire" value={money(sum.waste, currency, 0)} hint="Açıklanan kayıp" />
            <Stat label="Açıklanamayan kayıp" value={money(sum.loss, currency, 0)} tone={sum.loss > 0 ? 'bad' : 'good'}
              hint={sum.lossPct !== null ? `Teorik tüketimin ${pct(sum.lossPct)}'i${sum.surplus > 0 ? ` · ${money(sum.surplus, currency, 0)} fazla çıkan dahil` : ''}` : undefined} />
            <Stat label="Sayılan hammadde" value={`${sum.counted} / ${sum.lines.length}`} hint={uncountedUsed.length ? `${uncountedUsed.length} kullanılan kalem sayılmadı` : 'Kullanılanların hepsi sayıldı'} />
          </div>

          {(noOpeningCount > 0 || uncountedUsed.length > 0) && (
            <div className="mb-4 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {uncountedUsed.length > 0 && <>Dönem içinde satışta kullanılan {uncountedUsed.length} hammadde sayılmadı; gerçek tüketimleri bilinmediği için toplamlara katılmadı ("Sayılmayanlar" sekmesi). </>}
                {noOpeningCount > 0 && <>{noOpeningCount} hammaddenin açılışta sayımı yok; açılış stoğu sistemdeki kayıtlardan alındı, fark önceki dönemlerin kaybını da içerebilir.</>}
              </span>
            </div>
          )}

          <div className="mb-4 grid gap-4 xl:grid-cols-2">
            <Card title="En çok kayıp veren 10 hammadde" actions={<span className="text-xs text-slate-500">açıklanamayan, {currency}</span>}>
              {top.length ? (
                <div style={{ height: Math.max(160, top.length * 30) }}>
                  <ResponsiveContainer>
                    <BarChart data={top} layout="vertical" margin={{ left: 8, right: 56, top: 0, bottom: 0 }} barCategoryGap={6}>
                      <XAxis type="number" hide />
                      <YAxis type="category" dataKey="name" {...axisProps} width={170} />
                      <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, payload }) => {
                        const l = payload?.[0]?.payload?.l as VarianceLine | undefined;
                        return active && l ? <TooltipBox title={l.ing.name} rows={[
                          { label: 'Açıklanamayan', value: `${fmtStock(l.unexplained, l.ing.unit)} · ${money(l.lossValue)}` },
                          { label: 'Teorik tüketim', value: fmtStock(l.sold, l.ing.unit) },
                          { label: 'Gerçek tüketim', value: fmtStock(l.actual, l.ing.unit) },
                          { label: 'Kayıtlı fire', value: fmtStock(l.wasted, l.ing.unit) },
                        ]} /> : null;
                      }} />
                      <Bar isAnimationActive={false} dataKey="value" fill={C.s1} radius={[0, 4, 4, 0]} maxBarSize={16}
                        label={{ position: 'right', fill: C.text, fontSize: 11, formatter: (v: number) => money(v, '₺', 0) }} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState title="Açıklanamayan kayıp yok">Sayılan hammaddelerde teorik tüketimin üzerinde kayıp görünmüyor.</EmptyState>}
            </Card>

            <Card title="Sayım dönemlerine göre" actions={<span className="text-xs text-slate-500">son {trend.length} dönem, {currency}</span>}>
              {trend.length >= 2 ? (
                <div className="h-64">
                  <ResponsiveContainer>
                    <BarChart data={trend.map((t) => ({ label: t.label, loss: Math.round(t.s.loss), waste: Math.round(t.s.waste), t }))} margin={{ left: 0, right: 8, top: 8, bottom: 0 }} barGap={2}>
                      <CartesianGrid vertical={false} stroke={C.grid} />
                      <XAxis dataKey="label" {...axisProps} />
                      <YAxis {...axisProps} width={56} tickFormatter={(v: number) => money(v, '', 0)} />
                      <ReferenceLine y={0} stroke={C.grid} />
                      <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, payload }) => {
                        const t = payload?.[0]?.payload?.t as (typeof trend)[number] | undefined;
                        return active && t ? <TooltipBox title={`${fmtDate(t.from)} – ${fmtDate(t.to)}`} rows={[
                          { label: 'Açıklanamayan kayıp', value: money(t.s.loss, currency, 0), swatch: C.s1 },
                          { label: 'Kayıtlı fire', value: money(t.s.waste, currency, 0), swatch: C.s2 },
                          { label: 'Teorik tüketim', value: money(t.s.theoretical, currency, 0) },
                          { label: 'Kayıp oranı', value: t.s.lossPct === null ? '—' : pct(t.s.lossPct) },
                        ]} /> : null;
                      }} />
                      <Bar isAnimationActive={false} name="Açıklanamayan kayıp" dataKey="loss" fill={C.s1} radius={[4, 4, 0, 0]} maxBarSize={28} />
                      <Bar isAnimationActive={false} name="Kayıtlı fire" dataKey="waste" fill={C.s2} radius={[4, 4, 0, 0]} maxBarSize={28} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState title="Karşılaştırma için en az üç sayım gerekir">Her sayım bir önceki sayımla yeni bir dönem oluşturur.</EmptyState>}
            </Card>
          </div>

          <Card padded={false} title="Hammadde bazında" actions={<>
            <Tabs value={show} onChange={setShow} items={[
              { value: 'counted', label: `Sayılanlar (${sum.counted})` },
              { value: 'uncounted', label: `Sayılmayanlar (${sum.lines.filter((l) => !l.counted && (l.sold || l.purchased || l.wasted)).length})` },
            ]} />
            <SearchInput value={q} onChange={setQ} className="w-52" placeholder="Hammadde ara…" />
          </>}>
            {shown.length ? (
              <div className="max-h-[600px] overflow-auto">
                <table className={clsx(tableCls, 'min-w-[1100px]')}>
                  <thead className="sticky top-0 z-10 bg-white dark:bg-slate-900"><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2">Hammadde</th>
                    <th className="px-3 py-2 text-right">Açılış</th><th className="px-3 py-2 text-right">Giriş</th><th className="px-3 py-2 text-right">Kapanış</th>
                    <th className="px-3 py-2 text-right">Gerçek</th><th className="px-3 py-2 text-right">Teorik</th><th className="px-3 py-2 text-right">Fire</th>
                    <th className="px-3 py-2 text-right">Açıklanamayan</th><th className="px-3 py-2 text-right">Kayıp ₺</th><th className="px-3 py-2 text-right">Kayıp / teorik</th>
                  </tr></thead>
                  <tbody>
                    {shown.map((l) => {
                      const u = l.ing.unit;
                      const bad = l.counted && l.lossPct !== null && l.lossPct > 10 && l.lossValue > 50;
                      return (
                        <tr key={l.ingredientId}>
                          <td>
                            <span className="font-medium">{l.ing.name}</span>
                            <span className="block text-xs text-slate-500">{l.ing.group}{l.counted && !l.countedBefore && l.opening !== 0 ? ' · açılış sayımı yok' : ''}</span>
                          </td>
                          <td className="text-right tabular-nums text-slate-500">{fmtStock(l.opening, u)}</td>
                          <td className="text-right tabular-nums text-slate-500">{l.purchased ? fmtStock(l.purchased, u) : '—'}</td>
                          <td className="text-right tabular-nums text-slate-500">{l.counted ? fmtStock(l.closing, u) : '—'}</td>
                          <td className="text-right tabular-nums">{l.counted ? fmtStock(l.actual, u) : '—'}</td>
                          <td className="text-right tabular-nums">{fmtStock(l.sold, u)}</td>
                          <td className="text-right tabular-nums text-slate-500">{l.wasted ? fmtStock(l.wasted, u) : '—'}</td>
                          <td className={clsx('text-right tabular-nums', l.unexplained > 0 && 'font-medium')}>{l.counted ? fmtStock(l.unexplained, u) : '—'}</td>
                          <td className={clsx('text-right font-semibold tabular-nums', l.lossValue < 0 && 'text-slate-500')}>{l.counted ? money(l.lossValue) : money(l.theoreticalValue) + ' teorik'}</td>
                          <td className="text-right">
                            {!l.counted ? <Badge>Sayılmadı</Badge>
                              : l.lossPct === null ? <span className="text-xs text-slate-400">satış yok</span>
                              : <Badge tone={bad ? 'red' : l.lossPct > 5 ? 'amber' : 'green'}>{bad && <AlertTriangle className="mr-1 inline h-3 w-3" />}{pct(l.lossPct)}</Badge>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState title={show === 'counted' ? 'Bu dönemde sayılan hammadde yok' : 'Sayılmayan kullanılmış hammadde yok'} />}
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500 dark:border-slate-800">
              Değerler alış fiyatı + KDV ile hesaplanır (güncel fiyat). Eksi "açıklanamayan" sayımda beklenenden fazla çıkan stoktur (genelde reçetedeki gramaj gerçek kullanımdan fazla ya da bir mal girişi kaydedilmemiş).
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
