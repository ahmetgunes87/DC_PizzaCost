import { useMemo, useState } from 'react';
import { useBranchMenuId } from '../lib/branch';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, FlaskConical, Plus, Save, Trash2 } from 'lucide-react';
import { useEngine, useStore } from '../store';
import { useCan } from '../lib/auth';
import { CostEngine, affectedProducts, analyze, avg, menuRows, roundUp } from '../lib/calc';
import { fmtDate, money, pct } from '../lib/format';
import ProductPriceSim from './ProductPriceSim';
import {
  Badge, Button, Card, EmptyState, FoodCostBadge, IconButton, NumInput, PageHeader, Select, Stat, Tabs, Toggle, tableCls, useConfirm, useToast,
} from '../components/ui';

type Change = { key: string; kind: 'ingredient' | 'group' | 'all'; ref: string; pct: number };

type Mode = 'ingredient' | 'price';

export default function SimulationPage() {
  const [params, setParams] = useSearchParams();
  const mode: Mode = params.get('mod') === 'fiyat' ? 'price' : 'ingredient';
  const setMode = (m: Mode) => setParams(m === 'price' ? { mod: 'fiyat' } : {}, { replace: true });
  return (
    <div>
      <PageHeader title="Fiyat Simülasyonu" subtitle="Hammadde zamlarının veya satış fiyatı değişikliklerinin menüye etkisini önceden görün. Simülasyon verilerinizi değiştirmez; isterseniz sonunda uygularsınız." />
      <div className="mb-4">
        <Tabs<Mode> value={mode} onChange={setMode} items={[{ value: 'ingredient', label: 'Hammadde zammı' }, { value: 'price', label: 'Ürün fiyatı zammı' }]} />
      </div>
      {mode === 'ingredient' ? <IngredientSim /> : <ProductPriceSim />}
    </div>
  );
}

function IngredientSim() {
  const canSettings = useCan('settings');
  const canIngredients = useCan('ingredients');
  const canMenus = useCan('menus');
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const s = data.settings;
  const [changes, setChanges] = useState<Change[]>([{ key: '1', kind: 'all', ref: '', pct: 10 }]);
  const branchMenu = useBranchMenuId(data.menus);
  const [menuSel, setMenuId] = useState<string | null>(null);
  // varsayılan: seçili şubenin menüsü (şube değişince sayfa yeniden açılır)
  const menuId = menuSel && data.menus.some((m) => m.id === menuSel) ? menuSel : branchMenu;
  const [onlyAffected, setOnlyAffected] = useState(true);
  const groups = useMemo(() => [...new Set(data.ingredients.map((i) => i.group))].sort((a, b) => a.localeCompare(b, 'tr')), [data.ingredients]);

  /** ingredientId -> toplam % (aynı kaleme birden fazla kural uygulanırsa bileşik) */
  const perIng = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of changes) {
      const targets = c.kind === 'all' ? data.ingredients : c.kind === 'group' ? data.ingredients.filter((i) => i.group === c.ref) : data.ingredients.filter((i) => i.id === c.ref);
      targets.forEach((i) => m.set(i.id, ((1 + (m.get(i.id) ?? 0) / 100) * (1 + c.pct / 100) - 1) * 100));
    }
    return m;
  }, [changes, data.ingredients]);

  const simEngine = useMemo(() => {
    const ingredientPrice: Record<string, number> = {};
    perIng.forEach((p, id) => { const i = data.ingredients.find((x) => x.id === id); if (i) ingredientPrice[id] = i.packagePrice * (1 + p / 100); });
    return new CostEngine(data, { ingredientPrice });
  }, [perIng, data]);

  const affected = useMemo(() => affectedProducts(data, new Set(perIng.keys())), [data, perIng]);
  const rows = useMemo(() => menuRows(data, engine, menuId).map((r) => {
    const newCost = r.product ? simEngine.productCost(r.product.id) : 0;
    const b = analyze(newCost, r.item.price, s);
    const keepPrice = r.a.foodCostPct ? roundUp(newCost / (r.a.foodCostPct / 100) * (s.priceIncludesVat ? 1 + s.salesVatPct / 100 : 1), s.roundTo) : null;
    return { r, newCost, b, keepPrice, delta: r.a.cost ? ((newCost - r.a.cost) / r.a.cost) * 100 : 0 };
  }), [data, engine, simEngine, menuId, s]);

  const shown = rows.filter((x) => !onlyAffected || (x.r.product && affected.has(x.r.product.id))).sort((a, b) => b.delta - a.delta);
  const before = avg(rows.map((x) => x.r.a.foodCostPct));
  const after = avg(rows.map((x) => x.b.foodCostPct));
  const crossing = rows.filter((x) => x.r.a.status !== 'bad' && x.r.a.status !== 'loss' && (x.b.status === 'bad' || x.b.status === 'loss'));
  const monthly = data.sales[menuId] ?? {};
  const lostProfit = rows.reduce((a, x) => a + (x.newCost - x.r.a.cost) * (monthly[x.r.item.productId] ?? 0), 0);

  const upd = (k: string, p: Partial<Change>) => setChanges(changes.map((c) => (c.key === k ? { ...c, ...p } : c)));
  const saved = (data.scenarios ?? []).filter((sc) => !sc.price);
  const ingChanges = [...perIng.entries()].map(([ingredientId, p]) => ({ ingredientId, pct: p }));

  return (
    <div>
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[380px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title="Senaryo" actions={<Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setChanges([...changes, { key: String(Date.now()), kind: 'ingredient', ref: data.ingredients[0]?.id ?? '', pct: 10 }])}>Kural</Button>}>
            <div className="space-y-2">
              {changes.map((c) => (
                <div key={c.key} className="flex items-center gap-2">
                  <Select className="h-8 w-28 text-xs" value={c.kind} onChange={(e) => upd(c.key, { kind: e.target.value as Change['kind'], ref: e.target.value === 'group' ? groups[0] : e.target.value === 'ingredient' ? data.ingredients[0]?.id : '' })}>
                    <option value="all">Tümü</option><option value="group">Grup</option><option value="ingredient">Hammadde</option>
                  </Select>
                  {c.kind === 'group' && <Select className="h-8 flex-1 text-xs" value={c.ref} onChange={(e) => upd(c.key, { ref: e.target.value })}>{groups.map((g) => <option key={g}>{g}</option>)}</Select>}
                  {c.kind === 'ingredient' && <Select className="h-8 flex-1 text-xs" value={c.ref} onChange={(e) => upd(c.key, { ref: e.target.value })}>{[...data.ingredients].sort((a, b) => a.name.localeCompare(b.name, 'tr')).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select>}
                  {c.kind === 'all' && <span className="flex-1 text-xs text-slate-500">Tüm hammaddeler (genel enflasyon)</span>}
                  <NumInput compact value={c.pct} onChange={(v) => upd(c.key, { pct: v ?? 0 })} suffix="%" className="w-24" />
                  <IconButton title="Sil" onClick={() => setChanges(changes.filter((x) => x.key !== c.key))}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                </div>
              ))}
              {!changes.length && <p className="text-sm text-slate-500">Kural ekleyin.</p>}
            </div>
            <p className="mt-3 text-xs text-slate-500">{perIng.size} hammadde etkileniyor · {affected.size} ürünün maliyeti değişiyor. Negatif yüzde indirim anlamına gelir.</p>
            <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <Button size="sm" icon={<Save className="h-3.5 w-3.5" />} disabled={!perIng.size || !canSettings} title={!canSettings ? 'Ayar yetkisi gerekiyor' : undefined} onClick={() => {
                const name = prompt('Senaryo adı', `Senaryo ${fmtDate(new Date().toISOString().slice(0, 10))}`);
                if (name) { st.saveScenario({ name, changes: ingChanges }); toast('Senaryo eklendi — kalıcı olması için Kaydet ile onaylayın'); }
              }}>Kaydet</Button>
              <Button size="sm" variant="danger" icon={<Check className="h-3.5 w-3.5" />} disabled={!perIng.size || !canIngredients} title={!canIngredients ? 'Hammadde yetkisi gerekiyor' : undefined} onClick={async () => {
                if (await confirm(`${perIng.size} hammaddenin fiyatı güncellensin mi? Fiyat geçmişine eklenir; kalıcı olması için ardından Kaydet ile onaylamanız gerekir.`)) {
                  st.applyScenario(ingChanges, 'Simülasyondan uygulandı'); toast('Hammadde fiyatları güncellendi — kalıcı olması için Kaydet ile onaylayın'); setChanges([]);
                }
              }}>Hammadde fiyatlarına uygula</Button>
            </div>
          </Card>
          {saved.length > 0 && (
            <Card title="Kayıtlı senaryolar" padded={false}>
              <div className="overflow-x-auto"><table className={tableCls}><tbody>
                {saved.map((sc) => (
                  <tr key={sc.id}>
                    <td><p className="font-medium">{sc.name}</p><p className="text-xs text-slate-500">{fmtDate(sc.createdAt)} · {sc.changes.length} hammadde</p></td>
                    <td className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => setChanges(sc.changes.map((c, k) => ({ key: sc.id + k, kind: 'ingredient', ref: c.ingredientId, pct: Math.round(c.pct * 100) / 100 })))}>Yükle</Button>
                      <IconButton title="Sil" disabled={!canSettings} onClick={() => st.deleteScenario(sc.id)}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                    </td>
                  </tr>
                ))}
              </tbody></table></div>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Ortalama FC (şimdi)" value={pct(before)} />
            <Stat label="Ortalama FC (senaryo)" value={pct(after)} tone={after !== null && before !== null && after > before ? 'warn' : 'default'} hint={after !== null && before !== null ? `${after >= before ? '+' : ''}${(after - before).toFixed(1).replace('.', ',')} puan` : undefined} />
            <Stat label="Eşiği aşacak ürün" value={crossing.length} tone={crossing.length ? 'bad' : 'good'} hint={`Food cost %${s.warningFoodCostPct} üstüne çıkanlar`} />
            <Stat label="Aylık ek maliyet" value={Object.keys(monthly).length ? money(lostProfit, s.currency, 0) : '—'} hint={Object.keys(monthly).length ? 'Girilen satış adetlerine göre' : 'Menü Mühendisliği sayfasında satış adedi girin'} />
          </div>
          <Card padded={false} title={<span className="flex items-center gap-2"><FlaskConical className="h-4 w-4" /> Etki analizi</span>} actions={<>
            <Select value={menuId} onChange={(e) => setMenuId(e.target.value)} className="h-8 w-36 text-xs">{data.menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
            <Toggle checked={onlyAffected} onChange={setOnlyAffected} label="Sadece etkilenenler" />
            <Button size="sm" variant="primary" disabled={!canMenus || !shown.some((x) => x.keepPrice && x.keepPrice !== x.r.item.price)} title={!canMenus ? 'Menü fiyatı yetkisi gerekiyor' : undefined} onClick={async () => {
              const list = shown.filter((x) => x.keepPrice && x.r.item.price && x.keepPrice > x.r.item.price);
              if (await confirm(`${list.length} ürünün fiyatı mevcut food cost oranını koruyacak şekilde artırılsın mı?`)) {
                st.bulkSetPrices(menuId, list.map((x) => ({ productId: x.r.item.productId, price: x.keepPrice!, keepOld: true })));
                toast(`${list.length} fiyat güncellendi — kalıcı olması için Kaydet ile onaylayın`);
              }
            }}>Marjı koruyan fiyatları uygula</Button>
          </>}>
            {shown.length ? (
              <div className="max-h-[calc(100vh-330px)] overflow-auto">
                <table className={tableCls}>
                  <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2">Ürün</th><th className="px-3 py-2 text-right">Maliyet</th><th className="px-3 py-2 text-right">Yeni maliyet</th><th className="px-3 py-2 text-right">Δ</th>
                    <th className="px-3 py-2 text-right">Satış</th><th className="px-3 py-2 text-right">FC şimdi</th><th className="px-3 py-2 text-right">FC senaryo</th><th className="px-3 py-2 text-right">Marjı koruyan fiyat</th>
                  </tr></thead>
                  <tbody>
                    {shown.map(({ r, newCost, b, keepPrice, delta }) => (
                      <tr key={r.categoryId + r.item.productId}>
                        <td><Link className="font-medium hover:underline" to={`/urunler/${r.product?.id}`}>{r.product?.name}</Link><p className="text-xs text-slate-500">{r.categoryName}</p></td>
                        <td className="text-right tabular-nums">{money(r.a.cost)}</td>
                        <td className="text-right font-medium tabular-nums">{money(newCost)}</td>
                        <td className="text-right">{delta ? <Badge tone={delta > 0 ? 'red' : 'green'}>{delta > 0 ? '+' : ''}{pct(delta)}</Badge> : '—'}</td>
                        <td className="text-right tabular-nums">{money(r.a.price, s.currency, 0)}</td>
                        <td className="text-right"><FoodCostBadge fc={r.a.foodCostPct} status={r.a.status} /></td>
                        <td className="text-right"><FoodCostBadge fc={b.foodCostPct} status={b.status} /></td>
                        <td className="text-right tabular-nums">{money(keepPrice, s.currency, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState title="Etkilenen ürün yok" />}
          </Card>
        </div>
      </div>
      {dialog}
    </div>
  );
}
