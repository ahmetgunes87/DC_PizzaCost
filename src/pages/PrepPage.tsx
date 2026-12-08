import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChefHat, ClipboardList, Maximize2, Minimize2, Plus, Printer, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { api } from '../lib/api';
import { useCan } from '../lib/auth';
import { fmtDate, today, trIncludes, uid } from '../lib/format';
import { fmtStock, productionConsumption, toIngList, toSubList } from '../lib/stock';
import { WEEKDAYS, prepPlan, roundPrep } from '../lib/prep';
import { IngredientPicker, type PickItem } from '../components/IngredientPicker';
import {
  Badge, Button, Card, EmptyState, IconButton, Input, Modal, NumInput, PageHeader, SearchInput, Select, Stat, Tabs, Toggle, tableCls, useConfirm, useToast,
} from '../components/ui';
import type { SubRecipe } from '../types';

interface Forecast { date: string; weekday: number; weeks: number; days: string[]; daysWithSales: string[]; products: { productId: string; name: string; avg: number; samples: Record<string, number> }[] }
interface SubStockRow { subRecipeId: string; qty: number; lastMove: string; lastProduction: string | null }
interface SubMove { id: string; date: string; type: string; subRecipeId: string; qty: number; orderId: string | null; batchId: string | null; note: string; createdBy: string }

const SUB_MOVE_LABEL: Record<string, string> = { production: 'Üretim', sale: 'Satış', use: 'Başka reçetede', count: 'Sayım farkı', waste: 'Fire' };
const SUB_MOVE_TONE: Record<string, 'green' | 'slate' | 'blue' | 'red'> = { production: 'green', sale: 'slate', use: 'slate', count: 'blue', waste: 'red' };
const tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

/** Hazırlık planı: beklenen satıştan ara reçete ihtiyacı, hazırlık stoğu ve üretim kaydı */
export default function PrepPage() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState<'plan' | 'stock'>(params.get('sekme') === 'stok' ? 'stock' : 'plan');
  const [stock, setStock] = useState<Map<string, SubStockRow>>(new Map());
  const toast = useToast();
  const loadStock = useCallback(async () => {
    try { setStock(new Map((await api.prepStock()).map((r) => [r.subRecipeId, r]))); } catch (e) { toast((e as Error).message, 'err'); }
  }, [toast]);
  useEffect(() => { void loadStock(); }, [loadStock]);
  return (
    <div>
      <PageHeader title="Hazırlık Planı" subtitle="Geçmiş haftaların aynı günündeki satışlardan beklenen satış; reçetelerden ara reçete ihtiyacı. Stokta takip edilen ara reçeteler üretim kaydıyla stoğa girer, satışta bu stoktan düşer."
        actions={<Tabs value={tab} onChange={setTab} items={[{ value: 'plan', label: 'Günlük plan' }, { value: 'stock', label: 'Hazırlık stoğu' }]} />} />
      {tab === 'plan' ? <PlanTab stock={stock} onChanged={loadStock} /> : <StockTab stock={stock} onChanged={loadStock} />}
    </div>
  );
}

function PlanTab({ stock, onChanged }: { stock: Map<string, SubStockRow>; onChanged: () => void }) {
  const data = useStore();
  const engine = useEngine();
  const toast = useToast();
  const canStock = useCan('stock');
  const { confirm, dialog } = useConfirm();
  const [date, setDate] = useState(tomorrow());
  const [weeks, setWeeks] = useState(4);
  const [fc, setFc] = useState<Forecast | null>(null);
  const [override, setOverride] = useState<Map<string, number | null>>(new Map());
  const [extra, setExtra] = useState<{ key: string; productId: string }[]>([]);
  const [manualHave, setManualHave] = useState<Map<string, number | null>>(new Map());
  const [done, setDone] = useState<Set<string>>(new Set());
  const [kitchen, setKitchen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFc(null);
    api.prepForecast(date, weeks).then(setFc).catch((e) => toast((e as Error).message, 'err'));
  }, [date, weeks, toast]);
  useEffect(() => { setDone(new Set()); }, [date]);

  const subById = useMemo(() => new Map(data.subRecipes.map((s) => [s.id, s])), [data.subRecipes]);
  const productItems: PickItem[] = useMemo(() => data.products.filter((p) => !p.archived && p.lines.length).map((p) => ({ id: p.id, name: p.name, group: 'Ürün' })), [data.products]);
  const rows = useMemo(() => {
    const list = (fc?.products ?? []).filter((p) => engine.product(p.productId)).map((p) => ({ productId: p.productId, name: engine.product(p.productId)!.name, avg: p.avg, samples: p.samples }));
    for (const x of extra) if (x.productId && !list.some((r) => r.productId === x.productId)) list.push({ productId: x.productId, name: engine.product(x.productId)?.name ?? '?', avg: 0, samples: {} });
    return list.sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name, 'tr'));
  }, [fc, extra, engine]);
  const planned = (pid: string, avg: number) => { const o = override.get(pid); return o === undefined || o === null ? Math.round(avg) : o; };
  const items = rows.map((r) => ({ productId: r.productId, qty: planned(r.productId, r.avg) }));
  const onHand = (sid: string) => (subById.get(sid)?.stockTracked ? stock.get(sid)?.qty ?? 0 : manualHave.get(sid) ?? 0);
  const plan = useMemo(() => prepPlan(engine, items, onHand, (sid, q) => roundPrep(subById.get(sid)?.yieldUnit ?? 'g', q)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, JSON.stringify(items), stock, manualHave, subById]);
  const toDo = plan.filter((r) => r.toPrepare > 0);
  const recordable = toDo.filter((r) => subById.get(r.subId)?.stockTracked && done.has(r.subId));

  const record = async () => {
    if (!recordable.length) return;
    const lines = recordable.map((r) => `${subById.get(r.subId)!.name}: ${fmtStock(r.toPrepare, subById.get(r.subId)!.yieldUnit)}`);
    if (!(await confirm(<div className="space-y-2"><p><b>{fmtDate(today())}</b> tarihli üretim kaydedilsin mi?</p><ul className="list-disc pl-5">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      <p className="text-xs text-slate-500">Ara reçeteler hazırlık stoğuna girer; reçetedeki hammaddeler stoktan düşer.</p></div>, { title: 'Üretimi kaydet', okLabel: 'Kaydet', tone: 'primary' }))) return;
    setSaving(true);
    try {
      const r = await api.prepProduction({
        date: today(), note: `Hazırlık planı (${fmtDate(date)})`,
        items: recordable.map((x) => { const c = productionConsumption(engine, x.subId, x.toPrepare); return { subRecipeId: x.subId, qty: x.toPrepare, consumption: toIngList(c.ingredients), subConsumption: toSubList(c.subs) }; }),
      });
      toast(`${r.produced} ara reçete üretimi kaydedildi; ${r.ingredientMoves} hammadde stoktan düştü`);
      setDone(new Set());
      onChanged();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setSaving(false); }
  };

  const wd = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  if (kitchen) {
    return (
      <div className="fixed inset-0 z-50 overflow-auto bg-white p-6 text-slate-900 dark:bg-slate-950 dark:text-white">
        <div className="mb-6 flex items-center gap-3">
          <ChefHat className="h-8 w-8 text-brand-600" />
          <h1 className="text-3xl font-bold">{fmtDate(date)} {wd} · hazırlık</h1>
          <Button className="ml-auto" keepEnabled icon={<Minimize2 className="h-4 w-4" />} onClick={() => setKitchen(false)}>Kapat</Button>
        </div>
        <ul className="space-y-3">
          {toDo.map((r) => {
            const s = subById.get(r.subId)!;
            const on = done.has(r.subId);
            return (
              <li key={r.subId}>
                <button onClick={() => setDone((d) => { const n = new Set(d); if (n.has(r.subId)) n.delete(r.subId); else n.add(r.subId); return n; })}
                  className={clsx('flex w-full items-center gap-5 rounded-2xl p-5 text-left ring-2 transition', on ? 'bg-emerald-50 ring-emerald-400 dark:bg-emerald-950/40' : 'ring-slate-200 dark:ring-slate-700')}>
                  <span className={clsx('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-4 text-2xl font-bold', on ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300')}>{on ? '✓' : ''}</span>
                  <span className={clsx('text-3xl', on && 'text-slate-400 line-through')}><b className="tabular-nums">{fmtStock(r.toPrepare, s.yieldUnit)}</b> {s.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {!toDo.length && <p className="text-2xl text-slate-500">Bugün hazırlanacak ara reçete yok.</p>}
        {canStock && recordable.length > 0 && <Button variant="primary" className="mt-6 h-14 px-6 text-lg" disabled={saving} onClick={record}>{recordable.length} üretimi stoğa kaydet</Button>}
        {dialog}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <Input keepEnabled type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
        <Badge tone="blue">{wd}</Badge>
        <Select keepEnabled value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className="w-64">
          {[2, 4, 6, 8].map((w) => <option key={w} value={w}>Son {w} haftanın ortalaması</option>)}
        </Select>
        <span className="ml-auto flex gap-2">
          <Button keepEnabled icon={<Maximize2 className="h-4 w-4" />} onClick={() => setKitchen(true)}>Mutfak görünümü</Button>
          <Button keepEnabled icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>Yazdır</Button>
        </span>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 print:hidden">
        <Stat label="Beklenen satış" value={`${items.reduce((a, i) => a + i.qty, 0).toLocaleString('tr-TR')} adet`} hint={`${rows.length} ürün`} />
        <Stat label="Veri olan gün" value={`${fc?.daysWithSales.length ?? 0} / ${fc?.weeks ?? weeks}`} hint={`Önceki ${wd} günleri`} tone={fc && fc.daysWithSales.length < Math.min(2, fc.weeks) ? 'warn' : undefined} />
        <Stat label="Hazırlanacak ara reçete" value={toDo.length} />
        <Stat label="Stokta takip edilen" value={data.subRecipes.filter((s) => s.stockTracked).length} hint="Hazırlık stoğu sekmesinden açılır" />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card title="Beklenen satış" padded={false} className="print:hidden">
          {fc === null ? <p className="p-6 text-sm text-slate-500">Hesaplanıyor…</p> : rows.length ? (
            <div className="max-h-[60vh] overflow-auto">
              <table className={tableCls}>
                <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Ürün</th>
                  {fc.days.slice().reverse().map((d) => <th key={d} className="px-1 py-2 text-right font-normal" title={fmtDate(d)}>{fmtDate(d).slice(0, 5)}</th>)}
                  <th className="px-3 py-2 text-right">Ort.</th><th className="w-24 px-3 py-2 text-right">Plan</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.productId}>
                      <td><Link to={`/urunler/${r.productId}`} className="font-medium hover:underline">{r.name}</Link></td>
                      {fc.days.slice().reverse().map((d) => <td key={d} className="px-1 text-right text-xs tabular-nums text-slate-400">{r.samples[d] ?? (fc.daysWithSales.includes(d) ? 0 : '—')}</td>)}
                      <td className="text-right tabular-nums text-slate-500">{r.avg.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}</td>
                      <td><NumInput keepEnabled compact allowEmpty digits={0} value={planned(r.productId, r.avg)} onChange={(v) => setOverride((m) => new Map(m).set(r.productId, v))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title={`Önceki ${weeks} ${wd} gününde satış girişi yok`}>Satış Girişi veya POS Aktarımı ile satışlar girildikçe tahmin oluşur. Şimdilik aşağıdan ürün ekleyip adet girebilirsiniz.</EmptyState>
          )}
          <div className="border-t border-slate-100 p-3 dark:border-slate-800">
            {extra.map((x) => (
              <div key={x.key} className="mb-2 flex items-center gap-2">
                <IngredientPicker className="flex-1" value={x.productId} ingredients={productItems} noun="ürün" placeholder="Ürün ara…" onChange={(id) => setExtra((l) => l.map((y) => (y.key === x.key ? { ...y, productId: id } : y)))} />
                <IconButton keepEnabled title="Kaldır" onClick={() => setExtra((l) => l.filter((y) => y.key !== x.key))}><Trash2 className="h-3.5 w-3.5" /></IconButton>
              </div>
            ))}
            <Button size="sm" keepEnabled icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setExtra((l) => [...l, { key: uid('x'), productId: '' }])}>Ürün ekle</Button>
          </div>
        </Card>

        <Card title={<span className="flex items-center gap-2"><ClipboardList className="h-4 w-4" /> Hazırlık listesi · {fmtDate(date)} {wd}</span>} padded={false}
          actions={canStock && recordable.length > 0 ? <Button size="sm" variant="primary" disabled={saving} onClick={record}>{recordable.length} üretimi kaydet</Button> : undefined}>
          {plan.length ? (
            <table className={tableCls}>
              <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="w-8 px-3 py-2 print:hidden"></th><th className="px-3 py-2">Ara reçete</th><th className="px-3 py-2 text-right">İhtiyaç</th>
                <th className="w-36 px-3 py-2 text-right">Elde</th><th className="px-3 py-2 text-right">Hazırla</th>
              </tr></thead>
              <tbody>
                {plan.map((r) => {
                  const s = subById.get(r.subId)!;
                  return (
                    <tr key={r.subId} className={clsx(r.toPrepare === 0 && 'opacity-50')}>
                      <td className="print:hidden">{r.toPrepare > 0 && <input type="checkbox" title={s.stockTracked ? 'Hazırlandı (üretim olarak kaydedilir)' : 'Hazırlandı'} checked={done.has(r.subId)}
                        onChange={() => setDone((d) => { const n = new Set(d); if (n.has(r.subId)) n.delete(r.subId); else n.add(r.subId); return n; })} />}</td>
                      <td>
                        <Link to={`/ara-receteler/${r.subId}`} className="font-medium hover:underline">{s.name}</Link>
                        {s.stockTracked && <Badge tone="blue" className="ml-1.5">Stokta</Badge>}
                        <p className="text-xs text-slate-500" title={r.usedBy.map((u) => `${u.name}: ${fmtStock(u.qty, s.yieldUnit)}`).join('\n')}>{r.usedBy.slice(0, 3).map((u) => u.name).join(', ')}{r.usedBy.length > 3 ? ` +${r.usedBy.length - 3}` : ''}</p>
                      </td>
                      <td className="text-right tabular-nums text-slate-500">{fmtStock(r.need, s.yieldUnit)}</td>
                      <td className="text-right tabular-nums">
                        {s.stockTracked ? fmtStock(r.onHand, s.yieldUnit)
                          : <NumInput keepEnabled compact allowEmpty value={manualHave.get(r.subId) ?? null} suffix={s.yieldUnit} onChange={(v) => setManualHave((m) => new Map(m).set(r.subId, v))} />}
                      </td>
                      <td className="text-right text-base font-bold tabular-nums">{r.toPrepare > 0 ? fmtStock(r.toPrepare, s.yieldUnit) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <EmptyState title="Ara reçete ihtiyacı yok">Beklenen satıştaki ürünlerin reçetelerinde ara reçete bulunmuyor.</EmptyState>}
          <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800 print:hidden">
            "Elde" stokta takip edilen ara reçetelerde hazırlık stoğundan gelir; diğerlerinde elle girilir (kaydedilmez). Hazırla miktarı pratik adıma yukarı yuvarlanır.
            İşaretlenen ve stokta takip edilen kalemler <b>üretimi kaydet</b> ile stoğa işlenir.
          </p>
        </Card>
      </div>
      {dialog}
    </div>
  );
}

function StockTab({ stock, onChanged }: { stock: Map<string, SubStockRow>; onChanged: () => void }) {
  const subs = useStore((s) => s.subRecipes);
  const canRecipes = useCan('recipes');
  const canStock = useCan('stock');
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [moves, setMoves] = useState<SubMove[] | null>(null);
  const [modal, setModal] = useState<null | 'production' | 'count' | 'waste'>(null);
  const reload = useCallback(() => { api.prepMoves({ limit: 300 }).then(setMoves).catch((e) => { toast((e as Error).message, 'err'); setMoves([]); }); }, [toast]);
  useEffect(reload, [reload]);
  const tracked = subs.filter((s) => s.stockTracked).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const others = subs.filter((s) => !s.stockTracked).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const byId = new Map(subs.map((s) => [s.id, s]));
  const del = async (m: SubMove) => {
    if (!(await confirm(m.type === 'production' ? 'Bu üretim kaydı silinsin mi? Stoktan düşülen hammaddeler de geri alınır.' : 'Bu hareket silinsin mi?'))) return;
    try { await api.deletePrepMove(m.id); toast('Hareket silindi'); reload(); onChanged(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card title="Stokta takip edilen ara reçeteler" padded={false} actions={canStock && tracked.length ? <span className="flex gap-2">
          <Button size="sm" variant="primary" icon={<ChefHat className="h-3.5 w-3.5" />} onClick={() => setModal('production')}>Üretim gir</Button>
          <Button size="sm" onClick={() => setModal('count')}>Sayım gir</Button><Button size="sm" onClick={() => setModal('waste')}>Fire</Button></span> : undefined}>
          {tracked.length ? (
            <table className={tableCls}>
              <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="px-3 py-2">Ara reçete</th><th className="px-3 py-2 text-right">Stok</th><th className="px-3 py-2 text-right">Son üretim</th><th className="w-20"></th></tr></thead>
              <tbody>
                {tracked.map((s) => {
                  const r = stock.get(s.id);
                  return (
                    <tr key={s.id}>
                      <td><Link to={`/ara-receteler/${s.id}`} className="font-medium hover:underline">{s.name}</Link>
                        <p className="text-xs text-slate-500">Hammaddeler {s.deductAt === 'sale' ? 'satışta' : 'üretimde'} düşer</p></td>
                      <td className={clsx('text-right font-semibold tabular-nums', (r?.qty ?? 0) < 0 && 'text-rose-600')}>{fmtStock(r?.qty ?? 0, s.yieldUnit)}</td>
                      <td className="text-right text-xs text-slate-500">{r?.lastProduction ? fmtDate(r.lastProduction) : '—'}</td>
                      <td className="text-right">{canRecipes && <button className="text-xs text-slate-500 hover:underline" onClick={() => useStore.getState().updateSubRecipe(s.id, { stockTracked: false })}>Takibi bırak</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <EmptyState title="Takip edilen ara reçete yok">Aşağıdan, önceden hazırlanıp saklanan ara reçeteleri (sos, hamur) takibe alın.</EmptyState>}
        </Card>
        {canRecipes && others.length > 0 && (
          <Card title="Takibe al">
            <p className="mb-3 text-xs text-slate-500">Takibe alınan ara reçete satışta hammadde yerine hazırlık stoğundan düşer; hammaddeleri üretim kaydında düşer. Değişiklik alttaki <b>Kaydet</b> ile onaylanır.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {others.map((s) => <Toggle key={s.id} checked={false} label={s.name} onChange={() => useStore.getState().updateSubRecipe(s.id, { stockTracked: true })} />)}
            </div>
          </Card>
        )}
      </div>
      <Card title="Hazırlık stoğu hareketleri" padded={false}>
        {moves === null ? <p className="p-4 text-sm text-slate-500">Yükleniyor…</p> : moves.length ? (
          <div className="max-h-[65vh] overflow-auto">
            <table className={tableCls}>
              <tbody>
                {moves.map((m) => {
                  const s = byId.get(m.subRecipeId);
                  return (
                    <tr key={m.id}>
                      <td className="text-xs tabular-nums text-slate-500">{fmtDate(m.date)}</td>
                      <td><Badge tone={SUB_MOVE_TONE[m.type] ?? 'slate'}>{SUB_MOVE_LABEL[m.type] ?? m.type}</Badge></td>
                      <td className="font-medium">{s?.name ?? '—'}</td>
                      <td className={clsx('text-right tabular-nums', m.qty < 0 ? 'text-rose-600' : 'text-emerald-600')}>{m.qty > 0 ? '+' : ''}{fmtStock(m.qty, s?.yieldUnit ?? '')}</td>
                      <td className="max-w-[160px] truncate text-xs text-slate-500" title={m.note}>{m.note}{m.createdBy ? ` · ${m.createdBy}` : ''}</td>
                      <td>{canStock && !m.orderId && m.type !== 'use' && <IconButton title="Sil" className="hover:text-rose-600" onClick={() => del(m)}><Trash2 className="h-3.5 w-3.5" /></IconButton>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="Henüz hareket yok" />}
      </Card>
      {modal && <SubQtyModal kind={modal} subs={tracked} stock={stock} onClose={() => setModal(null)} onSaved={() => { reload(); onChanged(); }} />}
      {dialog}
    </div>
  );
}

const SUB_QTY_TITLE = { production: 'Üretim kaydı', count: 'Hazırlık stoğu sayımı', waste: 'Hazırlık stoğu firesi' } as const;

function SubQtyModal({ kind, subs, stock, onClose, onSaved }: { kind: 'production' | 'count' | 'waste'; subs: SubRecipe[]; stock: Map<string, SubStockRow>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const engine = useEngine();
  const { confirm, dialog } = useConfirm();
  const [date, setDate] = useState(today());
  const [vals, setVals] = useState<Map<string, number | null>>(new Map());
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const shown = subs.filter((s) => trIncludes(s.name, q));
  const filled = [...vals.entries()].filter(([, v]) => v !== null && v !== undefined && (kind === 'count' ? v >= 0 : v > 0));
  const add = (id: string, q: number) => setVals((m) => new Map(m).set(id, Math.round(((m.get(id) ?? 0) + q) * 1000) / 1000));
  const save = async () => {
    if (kind === 'production') {
      // üretilen ara reçetenin hammaddeleri (ve takip edilen iç ara reçeteleri) stoktan düşer
      const plan = filled.map(([id, qty]) => ({ s: subs.find((x) => x.id === id)!, qty: qty!, c: productionConsumption(engine, id, qty!) }));
      const ingNames = [...new Set(plan.flatMap((x) => [...x.c.ingredients.keys()].map((i) => engine.ingredient(i)?.name).filter(Boolean)))] as string[];
      const ok = await confirm(<div className="space-y-2">
        <p><b>{fmtDate(date)}</b> tarihli üretim kaydedilsin mi?</p>
        <ul className="list-disc pl-5">{plan.map((x) => <li key={x.s.id}>{x.s.name}: +{fmtStock(x.qty, x.s.yieldUnit)} hazırlık stoğuna girer</li>)}</ul>
        {ingNames.length > 0 && <p className="text-sm text-slate-500">Stoktan düşecek hammaddeler: {ingNames.slice(0, 12).join(', ')}{ingNames.length > 12 ? ` +${ingNames.length - 12}` : ''}</p>}
        {plan.some((x) => x.s.deductAt === 'sale') && <p className="text-sm text-slate-500">{plan.filter((x) => x.s.deductAt === 'sale').map((x) => x.s.name).join(', ')}: hammaddeleri satışta düşer, üretimde düşmez.</p>}
      </div>, { title: 'Üretimi kaydet', okLabel: 'Kaydet', tone: 'primary' });
      if (!ok) return;
      setBusy(true);
      try {
        const r = await api.prepProduction({ date, note: 'Üretim', items: plan.map((x) => ({ subRecipeId: x.s.id, qty: x.qty, consumption: toIngList(x.c.ingredients), subConsumption: toSubList(x.c.subs) })) });
        toast(`${r.produced} ara reçete üretimi kaydedildi; ${r.ingredientMoves} hammadde stoktan düştü`);
        onSaved(); onClose();
      } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
      return;
    }
    setBusy(true);
    try {
      if (kind === 'count') await api.prepCount({ date, counts: filled.map(([subRecipeId, counted]) => ({ subRecipeId, counted: counted! })) });
      else await api.prepWaste({ date, note: 'Fire', items: filled.map(([subRecipeId, qty]) => ({ subRecipeId, qty: qty! })) });
      toast(kind === 'count' ? 'Sayım kaydedildi' : 'Fire kaydedildi');
      onSaved(); onClose();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={SUB_QTY_TITLE[kind]} footer={<>
      <Button onClick={onClose}>Vazgeç</Button><Button variant="primary" disabled={!filled.length || busy} onClick={save}>{filled.length} kalemi kaydet</Button>
    </>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="w-40" />
        <SearchInput value={q} onChange={setQ} placeholder="Ara reçete ara…" className="min-w-0 flex-1 sm:max-w-xs" />
      </div>
      <table className={tableCls}>
        <tbody>
          {shown.length === 0 && <tr><td className="py-6 text-center text-slate-500">"{q}" ile eşleşen ara reçete yok</td></tr>}
          {shown.map((s) => (
            <tr key={s.id}>
              <td className="font-medium">{s.name}<p className="text-xs font-normal text-slate-500">Sistemde: {fmtStock(stock.get(s.id)?.qty ?? 0, s.yieldUnit)}{kind === 'production' && s.yieldQty > 0 && ` · 1 parti = ${fmtStock(s.yieldQty, s.yieldUnit)}`}</p></td>
              {kind === 'production' && <td className="w-24 text-right">{s.yieldQty > 0 && <Button size="sm" variant="ghost" onClick={() => add(s.id, s.yieldQty)}>+1 parti</Button>}</td>}
              <td className="w-40"><NumInput compact allowEmpty value={vals.get(s.id) ?? null} suffix={s.yieldUnit} onChange={(v) => setVals((m) => new Map(m).set(s.id, v))} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">{kind === 'production' ? 'Üretilen miktarı girin (ör. bir parti hamur). Ara reçete hazırlık stoğuna girer; reçetesindeki hammaddeler stoktan düşer (hammaddeleri satışta düşecek şekilde ayarlananlar hariç).' : kind === 'count' ? 'Sayılan miktarı girin; fark sayım farkı olarak işlenir.' : 'Atılan miktarı girin.'}</p>
      {dialog}
    </Modal>
  );
}
