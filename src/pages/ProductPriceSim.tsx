import { useMemo, useState } from 'react';
import { useBranchMenuId } from '../lib/branch';
import { Link } from 'react-router-dom';
import { Check, Plus, RotateCcw, Save, Tag, Target, Trash2 } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { useCan } from '../lib/auth';
import { avg, menuRows, roundUp } from '../lib/calc';
import { simulatePrices, type PriceRule } from '../lib/priceSim';
import { fmtDate, money, pct } from '../lib/format';
import {
  Badge, Button, Card, EmptyState, FoodCostBadge, IconButton, NumInput, Select, Stat, Toggle, tableCls, useConfirm, useToast,
} from '../components/ui';

/** Ürün / kategori bazlı satış fiyatı zammı simülasyonu */
export default function ProductPriceSim() {
  const canMenus = useCan('menus');
  const canSettings = useCan('settings');
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const s = data.settings;
  const branchMenu = useBranchMenuId(data.menus);
  const [menuSel, setMenuIdRaw] = useState<string | null>(null);
  // varsayılan: seçili şubenin menüsü (şubeler sonradan yüklenirse de izler)
  const menuId = menuSel && data.menus.some((m) => m.id === menuSel) ? menuSel : branchMenu;
  const [rules, setRules] = useState<PriceRule[]>([{ key: '1', kind: 'all', ref: '', pct: 10 }]);
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [volumePct, setVolumePct] = useState(0);
  const [onlyChanged, setOnlyChanged] = useState(true);

  const menu = data.menus.find((m) => m.id === menuId);
  const categories = useMemo(() => [...new Set(menu?.categories.map((c) => c.name) ?? [])], [menu]);
  const rows = useMemo(() => menuRows(data, engine, menuId).filter((r) => r.product), [data, engine, menuId]);
  const products = useMemo(() => {
    const seen = new Map<string, string>();
    rows.forEach((r) => seen.set(r.item.productId, r.product!.name));
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  }, [rows]);
  const monthly = data.sales[menuId] ?? {};
  const sim = useMemo(() => simulatePrices(rows, rules, overrides, s, monthly, volumePct), [rows, rules, overrides, s, monthly, volumePct]);

  const setMenuId = (id: string) => { setMenuIdRaw(id); setOverrides({}); setRules(rules.filter((r) => r.kind === 'all')); };
  const saved = (data.scenarios ?? []).filter((sc) => sc.price);
  const menuName = (id: string) => data.menus.find((m) => m.id === id)?.name ?? 'Silinmiş menü';
  const hasScenario = rules.length > 0 || Object.keys(overrides).length > 0;
  const saveScenario = () => {
    const name = prompt('Senaryo adı', `${menu?.name ?? 'Menü'} fiyat senaryosu ${fmtDate(new Date().toISOString().slice(0, 10))}`);
    if (!name) return;
    st.saveScenario({ name, changes: [], price: { menuId, rules: rules.map(({ kind, ref, pct: p }) => ({ kind, ref, pct: p })), overrides, volumePct } });
    toast('Senaryo eklendi — kalıcı olması için Kaydet ile onaylayın');
  };
  const loadScenario = (id: string) => {
    const sc = saved.find((x) => x.id === id)?.price;
    if (!sc) return;
    if (!data.menus.some((m) => m.id === sc.menuId)) { toast('Senaryonun menüsü artık yok'); return; }
    setMenuIdRaw(sc.menuId);
    setRules(sc.rules.map((r, k) => ({ ...r, key: `${id}-${k}` })));
    setOverrides({ ...sc.overrides });
    setVolumePct(sc.volumePct ?? 0);
  };
  const upd = (k: string, p: Partial<PriceRule>) => setRules(rules.map((r) => (r.key === k ? { ...r, ...p } : r)));
  const defaultRef = (kind: PriceRule['kind']) => (kind === 'category' ? categories[0] ?? '' : kind === 'product' ? products[0]?.[0] ?? '' : '');

  const changed = sim.lines.filter((l) => l.changed);
  const shown = sim.lines.filter((l) => !onlyChanged || l.changed || l.manual);
  const before = avg(sim.lines.map((l) => l.row.a.foodCostPct));
  const after = avg(sim.lines.map((l) => l.b.foodCostPct));
  const fixed = sim.lines.filter((l) => (l.row.a.status === 'bad' || l.row.a.status === 'loss') && l.b.status !== 'bad' && l.b.status !== 'loss');
  const stillBad = sim.lines.filter((l) => l.b.status === 'bad' || l.b.status === 'loss');
  const revDelta = sim.revenueNew - sim.revenueNow;
  const profitDelta = sim.profitNew - sim.profitNow;
  const signed = (v: number) => `${v >= 0 ? '+' : ''}${money(v, s.currency, 0)}`;

  /** Food cost'u hedefin üstündeki ürünlere hedefi tutturan fiyatı elle fiyat olarak yazar */
  const pullToTarget = () => {
    const next = { ...overrides };
    let n = 0;
    for (const l of sim.lines) {
      const fc = l.row.a.foodCostPct;
      if (fc === null || l.row.a.status === 'good' || !l.row.a.price) continue;
      const p = roundUp(l.row.a.targetPrice, s.roundTo);
      if (p > l.row.a.price) { next[l.row.item.productId] = p; n++; }
    }
    setOverrides(next);
    toast(n ? `${n} ürüne hedef food cost fiyatı yazıldı` : 'Hedefin üstünde ürün yok');
  };

  return (
    <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[380px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card title="Zam kuralları" actions={<Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setRules([...rules, { key: String(Date.now()), kind: 'product', ref: defaultRef('product'), pct: 10 }])}>Kural</Button>}>
          <div className="space-y-2">
            {rules.map((r) => (
              <div key={r.key} className="flex items-center gap-2">
                <Select className="h-8 w-28 text-xs" value={r.kind} onChange={(e) => { const kind = e.target.value as PriceRule['kind']; upd(r.key, { kind, ref: defaultRef(kind) }); }}>
                  <option value="all">Tümü</option><option value="category">Kategori</option><option value="product">Ürün</option>
                </Select>
                {r.kind === 'category' && <Select className="h-8 min-w-0 flex-1 text-xs" value={r.ref} onChange={(e) => upd(r.key, { ref: e.target.value })}>{categories.map((c) => <option key={c}>{c}</option>)}</Select>}
                {r.kind === 'product' && <Select className="h-8 min-w-0 flex-1 text-xs" value={r.ref} onChange={(e) => upd(r.key, { ref: e.target.value })}>{products.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>}
                {r.kind === 'all' && <span className="flex-1 text-xs text-slate-500">Menüdeki tüm ürünler</span>}
                <NumInput compact value={r.pct} onChange={(v) => upd(r.key, { pct: v ?? 0 })} suffix="%" className="w-24" />
                <IconButton title="Sil" onClick={() => setRules(rules.filter((x) => x.key !== r.key))}><Trash2 className="h-3.5 w-3.5" /></IconButton>
              </div>
            ))}
            {!rules.length && <p className="text-sm text-slate-500">Kural ekleyin ya da tablodan ürün fiyatını elle yazın.</p>}
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Bir ürüne birden fazla kural uyarsa bileşik uygulanır. Yeni fiyatlar {s.roundTo ? `${money(s.roundTo, s.currency, 0)} adımına yukarı yuvarlanır` : 'yuvarlanmaz'}. Negatif yüzde indirim anlamına gelir. Tablodan elle girilen fiyat kuralların önüne geçer.
          </p>
          <div className="mt-3 space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Beklenen satış adedi değişimi</p>
                <p className="text-xs text-slate-500">Zamlı ürünlerde müşteri kaybı tahmini (ör. −5)</p>
              </div>
              <NumInput compact value={volumePct} onChange={(v) => setVolumePct(v ?? 0)} suffix="%" className="w-24" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<Target className="h-3.5 w-3.5" />} onClick={pullToTarget}>Hedef FC'ye çek</Button>
              {Object.keys(overrides).length > 0 && <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setOverrides({})}>Elle fiyatları temizle</Button>}
            </div>
            <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
              <Button size="sm" icon={<Save className="h-3.5 w-3.5" />} disabled={!hasScenario || !canSettings} title={!canSettings ? 'Ayar yetkisi gerekiyor' : undefined} onClick={saveScenario}>Senaryoyu kaydet</Button>
            </div>
          </div>
        </Card>
        {saved.length > 0 && (
          <Card title="Kayıtlı fiyat senaryoları" padded={false}>
            <div className="overflow-x-auto"><table className={tableCls}><tbody>
              {saved.map((sc) => {
                const p = sc.price!;
                const nOv = Object.keys(p.overrides ?? {}).length;
                return (
                  <tr key={sc.id}>
                    <td>
                      <p className="font-medium">{sc.name}</p>
                      <p className="text-xs text-slate-500">{fmtDate(sc.createdAt)} · {menuName(p.menuId)} · {p.rules.length} kural{nOv ? ` · ${nOv} elle fiyat` : ''}{p.volumePct ? ` · adet ${p.volumePct > 0 ? '+' : ''}${p.volumePct}%` : ''}</p>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <Button size="sm" variant="ghost" onClick={() => loadScenario(sc.id)}>Yükle</Button>
                      <IconButton title="Sil" disabled={!canSettings} onClick={() => st.deleteScenario(sc.id)}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                    </td>
                  </tr>
                );
              })}
            </tbody></table></div>
          </Card>
        )}
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Ortalama FC (şimdi → senaryo)" value={pct(after)} tone={after !== null && before !== null && after < before ? 'good' : 'default'} hint={before !== null && after !== null ? `şimdi ${pct(before)} · ${after - before >= 0 ? '+' : ''}${(after - before).toFixed(1).replace('.', ',')} puan` : undefined} />
          <Stat label="Eşik altına inen ürün" value={fixed.length} tone={fixed.length ? 'good' : 'default'} hint={`${stillBad.length} ürün hâlâ %${s.warningFoodCostPct} üstünde`} />
          <Stat label="Aylık ciro farkı" value={sim.hasSales ? signed(revDelta) : '—'} tone={sim.hasSales && revDelta < 0 ? 'bad' : 'default'} hint={sim.hasSales ? `${money(sim.revenueNow, s.currency, 0)} → ${money(sim.revenueNew, s.currency, 0)}` : 'Satış Girişi sayfasından adet girin'} />
          <Stat label="Aylık brüt kâr farkı" value={sim.hasSales ? signed(profitDelta) : '—'} tone={sim.hasSales ? (profitDelta >= 0 ? 'good' : 'bad') : 'default'} hint={sim.hasSales ? `KDV hariç, ${volumePct ? `adet ${volumePct > 0 ? '+' : ''}${volumePct}% varsayımıyla` : 'adetler sabit varsayıldı'}` : undefined} />
        </div>
        <Card padded={false} title={<span className="flex items-center gap-2"><Tag className="h-4 w-4" /> Ürün bazlı etki</span>} actions={<>
          <Select value={menuId} onChange={(e) => setMenuId(e.target.value)} className="h-8 w-36 text-xs">{data.menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
          <Toggle checked={onlyChanged} onChange={setOnlyChanged} label="Sadece değişenler" />
          <Button size="sm" variant="primary" icon={<Check className="h-3.5 w-3.5" />} disabled={!canMenus || !changed.length} title={!canMenus ? 'Menü fiyatı yetkisi gerekiyor' : undefined} onClick={async () => {
            const list = [...new Map(changed.map((l) => [l.row.item.productId, { productId: l.row.item.productId, price: l.newPrice!, keepOld: true }])).values()];
            if (await confirm(`${menu?.name ?? 'Menü'} menüsünde ${list.length} ürünün satış fiyatı güncellensin mi? Eski fiyatlar "önceki fiyat" olarak saklanır; kalıcı olması için ardından Kaydet ile onaylamanız gerekir.`)) {
              st.bulkSetPrices(menuId, list);
              toast(`${list.length} fiyat güncellendi — kalıcı olması için Kaydet ile onaylayın`);
              setOverrides({}); setRules([]);
            }
          }}>Fiyatları menüye uygula</Button>
        </>}>
          {shown.length ? (
            <div className="max-h-[calc(100vh-330px)] overflow-auto">
              <table className={tableCls}>
                <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Ürün</th><th className="px-3 py-2 text-right">Maliyet</th><th className="px-3 py-2 text-right">Satış</th><th className="px-3 py-2 text-right">Zam</th>
                  <th className="px-3 py-2 text-right">Yeni fiyat</th><th className="px-3 py-2 text-right">FC şimdi</th><th className="px-3 py-2 text-right">FC senaryo</th>
                  <th className="px-3 py-2 text-right">Birim kâr</th>{sim.hasSales && <th className="px-3 py-2 text-right">Aylık kâr Δ</th>}
                </tr></thead>
                <tbody>
                  {shown.map((l) => {
                    const id = l.row.item.productId;
                    return (
                      <tr key={l.row.categoryId + id}>
                        <td><Link className="font-medium hover:underline" to={`/urunler/${id}`}>{l.row.product?.name}</Link><p className="text-xs text-slate-500">{l.row.categoryName}{l.qty ? ` · ${l.qty} adet/ay` : ''}</p></td>
                        <td className="text-right tabular-nums">{money(l.row.a.cost)}</td>
                        <td className="text-right tabular-nums">{money(l.row.a.price, s.currency, 0)}</td>
                        <td className="text-right">{l.changed ? <Badge tone={l.pct > 0 ? 'blue' : 'amber'}>{l.pct > 0 ? '+' : ''}{pct(l.pct)}</Badge> : '—'}</td>
                        <td className="text-right">
                          {l.row.a.price ? (
                            <div className="flex items-center justify-end gap-1">
                              <NumInput compact value={l.newPrice} digits={0} onChange={(v) => setOverrides((o) => { const n = { ...o }; if (v && v > 0) n[id] = v; else delete n[id]; return n; })} className={l.manual ? 'w-24 [&_input]:border-brand-400' : 'w-24'} />
                              {l.manual && <IconButton title="Kurala dön" onClick={() => setOverrides((o) => { const n = { ...o }; delete n[id]; return n; })}><RotateCcw className="h-3.5 w-3.5" /></IconButton>}
                            </div>
                          ) : <span className="text-xs text-slate-400">Fiyat yok</span>}
                        </td>
                        <td className="text-right"><FoodCostBadge fc={l.row.a.foodCostPct} status={l.row.a.status} /></td>
                        <td className="text-right"><FoodCostBadge fc={l.b.foodCostPct} status={l.b.status} /></td>
                        <td className="text-right tabular-nums">
                          {money(l.b.profit, s.currency, 0)}
                          {l.changed && l.row.a.profit !== null && l.b.profit !== null && <p className="text-xs text-slate-500">şimdi {money(l.row.a.profit, s.currency, 0)}</p>}
                        </td>
                        {sim.hasSales && <td className="text-right tabular-nums">{l.qty ? signed(l.profitNew - l.profitNow) : '—'}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <EmptyState title={onlyChanged ? 'Fiyatı değişen ürün yok' : 'Menüde ürün yok'}>{onlyChanged ? 'Kural ekleyin veya "Sadece değişenler" seçeneğini kapatıp fiyatları elle girin.' : undefined}</EmptyState>}
        </Card>
      </div>
      {dialog}
    </div>
  );
}
