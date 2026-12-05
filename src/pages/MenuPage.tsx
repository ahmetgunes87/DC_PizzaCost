import { useEffect, useMemo, useState } from 'react';
import { ALLERGEN_LABEL, productNutrition } from '../lib/nutrition';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDown, ArrowUp, Copy, Download, Eye, FolderPlus, MoreHorizontal, Pencil, Plus, Printer, Tags, Trash2, Wand2,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { avg, categorySettings, menuRows, multiplierFor, roundUp, type MenuRow } from '../lib/calc';
import { money, pct, trIncludes } from '../lib/format';
import {
  Badge, Button, Card, EmptyState, FcBar, Field, FoodCostBadge, IconButton, Input, Modal, NumInput, PageHeader,
  SearchInput, Select, Tabs, TextInlineEdit, Toggle, tableCls, useConfirm, useToast,
} from '../components/ui';
import { exportMenuXlsx } from '../lib/excel';

type Filter = 'all' | 'problem' | 'none' | 'good';

export default function MenuPage() {
  const { menuId = '' } = useParams();
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const s = data.settings;
  const menu = data.menus.find((m) => m.id === menuId);
  const [q, setQ] = useState('');
  const [params] = useSearchParams();
  // Genel Bakış'tan gelen bağlantılar: ?durum=problem|none|good, ?kat=<kategori id>
  const [filter, setFilter] = useState<Filter>(() => (['problem', 'none', 'good'] as const).find((x) => x === params.get('durum')) ?? 'all');
  const focusCat = params.get('kat');
  useEffect(() => {
    if (!focusCat) return;
    const t = setTimeout(() => document.getElementById(`cat-${focusCat}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    return () => clearTimeout(t);
  }, [focusCat]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [addTo, setAddTo] = useState<string | null>(null);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [showHidden, setShowHidden] = useState(false);

  // tüm satırlar (gizli/pasif dahil); hesaplar ve ortalamalar yalnızca görünenlerle yapılır
  const allRows = useMemo(() => menuRows(data, engine, menuId, { includeHidden: true }), [data, engine, menuId]);
  const rows = useMemo(() => allRows.filter((r) => !r.hidden), [allRows]);
  const hiddenCount = allRows.length - rows.length;
  if (!menu) return (
    <div>
      <EmptyState title={data.menus.length ? 'Menü bulunamadı' : 'Henüz menü yok'}>
        <p className="mb-3">Menü; reçetelerinizi kategorilere ayırıp satış fiyatlarını belirlediğiniz listedir (ör. Ana Menü, Paket Servis, şube menüsü).</p>
        <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setNewMenuOpen(true)}>Menü oluştur</Button>
      </EmptyState>
      <NewMenuModal open={newMenuOpen} onClose={() => setNewMenuOpen(false)} />
    </div>
  );

  const visible = (r: MenuRow) =>
    (!q || trIncludes(r.product?.name ?? '', q)) &&
    (filter === 'all' || (filter === 'problem' && (r.a.status === 'bad' || r.a.status === 'loss' || r.a.status === 'warn')) ||
      (filter === 'none' && r.a.status === 'none') || (filter === 'good' && r.a.status === 'good'));

  const key = (r: MenuRow) => r.categoryId + '|' + r.item.productId;
  const catAverages = menu.categories.map((c) => ({ c, fc: avg(rows.filter((r) => r.categoryId === c.id).map((r) => r.a.foodCostPct)) }));
  const allFc = avg(rows.map((r) => r.a.foodCostPct));

  const toggleSel = (k: string) => setSelected((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });

  return (
    <div>
      <PageHeader
        title={<span className="flex items-center gap-2">{menu.name}<IconButton title="Yeniden adlandır" onClick={() => { const n = prompt('Menü adı', menu.name); if (n?.trim()) st.renameMenu(menu.id, n.trim()); }}><Pencil className="h-4 w-4" /></IconButton></span>}
        subtitle={`${rows.length} ürün · ${menu.categories.length} kategori · Ortalama kâr oranı ${pct(allFc === null ? null : 100 - allFc)}`}
        actions={<>
          <Button icon={<Wand2 className="h-4 w-4" />} variant="primary" onClick={() => setBulkOpen(true)}>Toplu fiyatlandır{selected.size ? ` (${selected.size})` : ''}</Button>
          <Button icon={<FolderPlus className="h-4 w-4" />} onClick={() => { const n = prompt('Kategori adı'); if (n?.trim()) st.addCategory(menu.id, n.trim()); }}>Kategori</Button>
          <Button keepEnabled icon={<Download className="h-4 w-4" />} onClick={() => exportMenuXlsx(useStore.getState(), menu.id)}>Excel</Button>
          <Button keepEnabled icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>Yazdır</Button>
          <Button icon={<Copy className="h-4 w-4" />} onClick={() => setNewMenuOpen(true)}>Yeni menü</Button>
          {data.menus.length > 1 && (
            <IconButton title="Menüyü sil" className="hover:text-rose-600" onClick={async () => {
              if (await confirm(<>"{menu.name}" menüsü silinsin mi? Reçeteler silinmez, sadece bu menüdeki fiyatlar kaybolur.</>)) { st.deleteMenu(menu.id); nav('/'); }
            }}><Trash2 className="h-4 w-4" /></IconButton>
          )}
        </>}
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8 print:hidden">
        {catAverages.map(({ c, fc }) => (
          <a key={c.id} href={`#cat-${c.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} className="rounded-lg bg-white px-3 py-2 ring-1 ring-slate-200 hover:ring-brand-300 dark:bg-slate-900 dark:ring-slate-800">
            <p className="truncate text-xs text-slate-500">{c.name}</p>
            <p className="text-sm font-semibold tabular-nums">{pct(fc === null ? null : 100 - fc)} <span className="text-xs font-normal text-slate-400">kâr</span></p>
          </a>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <SearchInput value={q} onChange={setQ} className="w-64" placeholder="Ürün ara…" />
        <Tabs value={filter} onChange={setFilter} items={[
          { value: 'all', label: 'Tümü' },
          { value: 'problem', label: `Dikkat (${rows.filter((r) => ['warn', 'bad', 'loss'].includes(r.a.status)).length})` },
          { value: 'none', label: `Fiyatsız (${rows.filter((r) => r.a.status === 'none').length})` },
          { value: 'good', label: 'Hedefte' },
        ]} />
        {hiddenCount > 0 && <Toggle keepEnabled checked={showHidden} onChange={setShowHidden} label={`Gizli / pasif ürünleri göster (${hiddenCount})`} />}
        {selected.size > 0 && <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Seçimi temizle</Button>}
      </div>

      <div className="space-y-4">
        {menu.categories.map((c, ci) => {
          const catRows = (showHidden ? allRows : rows).filter((r) => r.categoryId === c.id && visible(r) && !(r.hidden && filter !== 'all'));
          const all = rows.filter((r) => r.categoryId === c.id);
          const fc = avg(all.map((r) => r.a.foodCostPct));
          const cs = categorySettings(s, c.name);
          if (!catRows.length && (q || filter !== 'all')) return null;
          const selectable = catRows.filter((r) => !r.hidden);
          const allSel = selectable.length > 0 && selectable.every((r) => selected.has(key(r)));
          const catHidden = allRows.filter((r) => r.categoryId === c.id && r.hidden).length;
          return (
            <Card key={c.id} padded={false}
              title={<span id={`cat-${c.id}`} className="flex items-center gap-2">
                <TextInlineEdit value={c.name} onChange={(v) => st.renameCategory(menu.id, c.id, v)} className="w-auto font-semibold" />
                <Badge>{all.length} ürün</Badge>
                {catHidden > 0 && <Badge tone="amber">{catHidden} gizli</Badge>}
                <Badge tone={fc === null ? 'slate' : fc > cs.warningFoodCostPct ? 'red' : fc > cs.targetFoodCostPct ? 'amber' : 'green'}>Ort. kâr {pct(fc === null ? null : 100 - fc)}</Badge>
              </span>}
              actions={<div className="flex items-center print:hidden">
                <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAddTo(c.id)}>Ürün ekle</Button>
                <IconButton title="Yukarı taşı" disabled={ci === 0} onClick={() => st.moveCategory(menu.id, c.id, -1)}><ArrowUp className="h-4 w-4" /></IconButton>
                <IconButton title="Aşağı taşı" disabled={ci === menu.categories.length - 1} onClick={() => st.moveCategory(menu.id, c.id, 1)}><ArrowDown className="h-4 w-4" /></IconButton>
                <IconButton title="Kategoriyi sil" className="hover:text-rose-600" onClick={async () => {
                  if (await confirm(`"${c.name}" kategorisi ve içindeki ${all.length} menü kaydı silinsin mi? Reçeteler korunur.`)) st.deleteCategory(menu.id, c.id);
                }}><Trash2 className="h-4 w-4" /></IconButton>
              </div>}
            >
              <div className="overflow-x-auto">
                <table className={clsx(tableCls, 'min-w-[1000px]')}>
                  <thead>
                    <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="w-8 px-3 py-2 print:hidden"><input type="checkbox" checked={allSel} onChange={() => setSelected((p) => { const n = new Set(p); selectable.forEach((r) => allSel ? n.delete(key(r)) : n.add(key(r))); return n; })} /></th>
                      <th className="px-3 py-2">Ürün</th>
                      <th className="px-3 py-2 text-right">Maliyet</th>
                      <th className="px-3 py-2 text-right" title={`Maliyet × ${cs.recommendedMultiplier}`}>Tavsiye</th>
                      <th className="px-3 py-2 text-right" title={`Food cost %${cs.targetFoodCostPct} için gereken fiyat`}>Hedef fiyat</th>
                      <th className="px-3 py-2 text-right">Eski fiyat</th>
                      <th className="w-32 px-3 py-2 text-right">Satış fiyatı</th>
                      <th className="px-3 py-2 text-right">Food cost</th>
                      <th className="w-28 px-3 py-2"></th>
                      <th className="px-3 py-2 text-right">Kâr oranı</th>
                      <th className="px-3 py-2 text-right">Brüt kâr</th>
                      <th className="w-10 px-3 py-2 print:hidden"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {catRows.map((r) => (
                      <tr key={key(r)} className={clsx(selected.has(key(r)) && 'bg-brand-50/60 dark:bg-brand-950/30', r.hidden && 'print:hidden [&>td:not(:nth-child(2))]:opacity-40 [&>td:nth-child(2)>a]:opacity-60')}>
                        <td className="print:hidden">{!r.hidden && <input type="checkbox" checked={selected.has(key(r))} onChange={() => toggleSel(key(r))} />}</td>
                        <td>
                          <Link to={`/urunler/${r.product?.id}`} className="font-medium hover:text-brand-700 hover:underline">{r.product?.name ?? '— silinmiş ürün —'}</Link>
                          {r.product && !r.product.lines.length && <Badge tone="red" className="ml-2">Reçete yok</Badge>}
                          {r.product && r.product.lines.length > 0 && (() => { const al = productNutrition(engine, r.product.id).allergens; return al.length ? <p className="text-[11px] text-amber-700 dark:text-amber-400">{al.map((a) => ALLERGEN_LABEL[a]).join(' · ')}</p> : null; })()}
                          {r.hidden && (
                            <span className="ml-2 inline-flex items-center gap-1">
                              <Badge tone="amber">{r.hidden === 'inactive' ? 'Pasif' : 'Bu menüde gizli'}</Badge>
                              <button className="inline-flex items-center gap-0.5 text-xs text-brand-700 hover:underline" onClick={() => { if (r.hidden === 'inactive') st.setProductFlags([r.item.productId], { archived: false }); st.setMenuItemsHidden(menu.id, [r.item.productId], false); }}>
                                <Eye className="h-3 w-3" />{r.hidden === 'inactive' ? 'Aktif yap ve göster' : 'Göster'}
                              </button>
                            </span>
                          )}
                        </td>
                        <td className="text-right tabular-nums">{money(r.a.cost)}</td>
                        <td className="text-right tabular-nums text-slate-500">{money(r.a.recommended, s.currency, 0)}</td>
                        <td className="text-right tabular-nums text-slate-500">{money(roundUp(r.a.targetPrice, s.roundTo), s.currency, 0)}</td>
                        <td className="text-right tabular-nums text-slate-500">
                          {money(r.a.oldPrice, s.currency, 0)}
                          {r.a.priceChangePct !== null && <span className={clsx('ml-1 text-xs', r.a.priceChangePct >= 0 ? 'text-emerald-600' : 'text-rose-600')}>{r.a.priceChangePct >= 0 ? '+' : ''}{pct(r.a.priceChangePct, 0)}</span>}
                        </td>
                        <td>
                          <NumInput compact allowEmpty value={r.item.price} digits={2} suffix={s.currency} onChange={(v) => {
                            st.updateMenuItem(menu.id, r.categoryId, r.item.productId, {
                              price: v, ...(r.item.price && v !== r.item.price ? { oldPrice: r.item.price } : {}),
                            });
                          }} />
                        </td>
                        <td className="text-right"><FoodCostBadge fc={r.a.foodCostPct} status={r.a.status} /></td>
                        <td><FcBar fc={r.a.foodCostPct} target={cs.targetFoodCostPct} warn={cs.warningFoodCostPct} /></td>
                        <td className="text-right tabular-nums">{pct(r.a.marginPct)}</td>
                        <td className="text-right tabular-nums">{money(r.a.profit)}</td>
                        <td className="print:hidden"><RowMenu menuId={menu.id} row={r} /></td>
                      </tr>
                    ))}
                    {!catRows.length && <tr><td colSpan={12} className="py-6 text-center text-slate-500">Bu kategoride ürün yok.</td></tr>}
                  </tbody>
                </table>
              </div>
            </Card>
          );
        })}
      </div>

      <AddItemModal menuId={menu.id} catId={addTo} onClose={() => setAddTo(null)} />
      <BulkPriceModal open={bulkOpen} onClose={() => setBulkOpen(false)} menuId={menu.id} rows={rows} selected={selected}
        onDone={(n) => { toast(`${n} ürünün fiyatı güncellendi — kalıcı olması için Kaydet ile onaylayın`); setSelected(new Set()); }} />
      <NewMenuModal open={newMenuOpen} onClose={() => setNewMenuOpen(false)} copyFrom={menu.id} copyName={menu.name} />
      {dialog}
    </div>
  );
}

function RowMenu({ menuId, row }: { menuId: string; row: MenuRow }) {
  const [open, setOpen] = useState(false);
  const menu = useStore((s) => s.menus.find((m) => m.id === menuId));
  const st = useStore.getState();
  return (
    <div className="relative">
      <IconButton title="İşlemler" onClick={() => setOpen(!open)}><MoreHorizontal className="h-4 w-4" /></IconButton>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-30 mt-1 w-56 rounded-lg bg-white py-1 text-sm shadow-lg ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700">
            <p className="px-3 py-1 text-xs text-slate-500">Kategoriye taşı</p>
            {menu?.categories.filter((c) => c.id !== row.categoryId).map((c) => (
              <button key={c.id} className="block w-full px-3 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-700" onClick={() => { st.moveMenuItem(menuId, row.categoryId, row.item.productId, c.id); setOpen(false); }}>{c.name}</button>
            ))}
            <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
            <button className="block w-full px-3 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-700" onClick={() => {
              st.updateMenuItem(menuId, row.categoryId, row.item.productId, { price: roundUp(row.a.recommended, useStore.getState().settings.roundTo), oldPrice: row.item.price ?? row.item.oldPrice });
              setOpen(false);
            }}>Tavsiye fiyatı uygula</button>
            {row.hidden !== 'inactive' && (
              <button className="block w-full px-3 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-700" title="Ürün yalnızca bu menüde gizlenir; diğer şubelerin menüleri etkilenmez"
                onClick={() => { st.setMenuItemsHidden(menuId, [row.item.productId], !row.item.hidden); setOpen(false); }}>
                {row.item.hidden ? 'Bu menüde göster' : 'Bu menüde gizle'}
              </button>
            )}
            <button className="block w-full px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950" onClick={() => { st.removeMenuItem(menuId, row.categoryId, row.item.productId); setOpen(false); }}>Menüden çıkar</button>
          </div>
        </>
      )}
    </div>
  );
}

function AddItemModal({ menuId, catId, onClose }: { menuId: string; catId: string | null; onClose: () => void }) {
  const products = useStore((s) => s.products);
  const menu = useStore((s) => s.menus.find((m) => m.id === menuId));
  const engine = useEngine();
  const st = useStore.getState();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const catItems = menu?.categories.find((c) => c.id === catId)?.items ?? [];
  const inMenu = new Set(catItems.map((i) => i.productId));
  const hiddenHere = new Set(catItems.filter((i) => i.hidden).map((i) => i.productId));
  const list = products.filter((p) => !p.archived && trIncludes(p.name, q));
  const mult = multiplierFor(st.settings, menu?.categories.find((c) => c.id === catId)?.name);
  return (
    <Modal open={!!catId} onClose={onClose} title="Menüye ürün ekle" size="lg">
      <div className="mb-3 flex gap-2">
        <SearchInput value={q} onChange={setQ} className="flex-1" placeholder="Reçete ara…" />
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => {
          const id = st.addProduct({ name: q.trim() || 'Yeni Ürün' });
          if (catId) st.addMenuItem(menuId, catId, id);
          onClose();
          nav(`/urunler/${id}`);
        }}>Yeni reçete oluştur</Button>
      </div>
      <div className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200 dark:divide-slate-800 dark:ring-slate-800">
        {list.map((p) => (
          <button key={p.id} disabled={inMenu.has(p.id)} onClick={() => catId && st.addMenuItem(menuId, catId, p.id, roundUp(engine.productCost(p.id) * mult, st.settings.roundTo))}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50 disabled:opacity-40 dark:hover:bg-slate-800">
            <span className="font-medium">{p.name}</span>
            <span className="tabular-nums text-slate-500">{inMenu.has(p.id) ? (hiddenHere.has(p.id) ? 'Eklendi (gizli)' : 'Eklendi') : money(engine.productCost(p.id))}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">Eklenen ürünün fiyatı tavsiye fiyat (maliyet × {mult}) olarak başlar; tabloda değiştirebilirsiniz.</p>
    </Modal>
  );
}

type Method = 'pct' | 'recommended' | 'target' | 'round' | 'fixed' | 'manual';

function BulkPriceModal({ open, onClose, menuId, rows, selected, onDone }: {
  open: boolean; onClose: () => void; menuId: string; rows: MenuRow[]; selected: Set<string>; onDone: (n: number) => void;
}) {
  const s = useStore((x) => x.settings);
  const st = useStore.getState();
  const [scope, setScope] = useState<'selected' | 'all' | 'problem' | string>(selected.size ? 'selected' : 'all');
  const [method, setMethod] = useState<Method>('pct');
  const [value, setValue] = useState<number | null>(10);
  /** Boş: her ürün kendi kategorisinin hedefiyle (kategori hedefi yoksa genel hedef) */
  const [targetFc, setTargetFc] = useState<number | null>(Object.keys(s.categoryTargets ?? {}).length ? null : s.targetFoodCostPct);
  const [step, setStep] = useState<number | null>(s.roundTo);
  const [onlyUp, setOnlyUp] = useState(true);
  const [keepOld, setKeepOld] = useState(true);
  const [onlyChanging, setOnlyChanging] = useState(true);
  /** Elle girilen fiyatlar (ürün bazında; yöntem/kapsam değişse de korunur) */
  const [manual, setManual] = useState<Record<string, number | null>>({});
  /** Uygulamadan çıkarılan ürünler */
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const menu = useStore((x) => x.menus.find((m) => m.id === menuId));

  const scoped = rows.filter((r) => r.product &&
    (scope === 'all' || (scope === 'selected' && selected.has(r.categoryId + '|' + r.item.productId)) ||
      (scope === 'problem' && ['warn', 'bad', 'loss', 'none'].includes(r.a.status)) || scope === r.categoryId));

  const computed = (r: MenuRow): number | null => {
    const cur = r.item.price;
    let np: number | null = cur;
    if (method === 'manual') return cur;
    if (method === 'pct') np = cur ? cur * (1 + (value ?? 0) / 100) : null;
    if (method === 'recommended') np = r.a.recommended;
    if (method === 'target') {
      const t = targetFc ?? categorySettings(s, r.categoryName).targetFoodCostPct;
      np = t > 0 ? (s.priceIncludesVat ? (r.a.cost / (t / 100)) * (1 + s.salesVatPct / 100) : r.a.cost / (t / 100)) : null;
    }
    if (method === 'fixed') np = cur !== null ? cur + (value ?? 0) : null;
    if (np !== null && step) np = roundUp(np, step);
    if (np !== null && onlyUp && cur && np < cur) np = cur;
    return np;
  };

  const all = scoped.map((r) => {
    const pid = r.item.productId;
    const calc = computed(r);
    const isManual = pid in manual;
    const final = isManual ? manual[pid] : calc;
    const changes = final !== null && final !== undefined && final > 0 && final !== r.item.price;
    return { r, pid, cur: r.item.price, calc, final, isManual, changes, included: changes && !excluded.has(pid) };
  });
  const showAllRows = method === 'manual' || !onlyChanging;
  const list = showAllRows ? all : all.filter((x) => x.changes || x.isManual);
  const toApply = all.filter((x) => x.included);
  const manualCount = all.filter((x) => x.isManual).length;

  const setManualPrice = (pid: string, calc: number | null, v: number | null) =>
    setManual((m) => {
      const n = { ...m };
      if (v === calc) delete n[pid]; else n[pid] = v;
      return n;
    });

  return (
    <Modal open={open} onClose={onClose} title="Toplu fiyatlandırma" size="xl"
      footer={<>
        {manualCount > 0 && <Button variant="ghost" className="mr-auto" onClick={() => setManual({})}>Manuel girişleri temizle ({manualCount})</Button>}
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="primary" disabled={!toApply.length} onClick={() => {
          st.bulkSetPrices(menuId, toApply.map((p) => ({ productId: p.pid, price: p.final!, keepOld })));
          onDone(toApply.length);
          setManual({}); setExcluded(new Set());
          onClose();
        }}>{toApply.length} ürüne uygula</Button>
      </>}>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Kapsam">
          <Select value={scope} onChange={(e) => setScope(e.target.value)}>
            {selected.size > 0 && <option value="selected">Seçili ürünler ({selected.size})</option>}
            <option value="all">Tüm menü</option>
            <option value="problem">Hedef dışı ve fiyatsızlar</option>
            {menu?.categories.map((c) => <option key={c.id} value={c.id}>Kategori: {c.name}</option>)}
          </Select>
        </Field>
        <Field label="Yöntem">
          <Select value={method} onChange={(e) => setMethod(e.target.value as Method)}>
            <option value="pct">Yüzde artış / indirim</option>
            <option value="fixed">Sabit tutar ekle</option>
            <option value="recommended">Tavsiye fiyat (maliyet × {Object.keys(s.categoryMultipliers ?? {}).length ? 'kategori çarpanı' : s.recommendedMultiplier})</option>
            <option value="target">Hedef food cost'a göre</option>
            <option value="round">Sadece yuvarla</option>
            <option value="manual">Manuel giriş (fiyatları elle yaz)</option>
          </Select>
        </Field>
        {(method === 'pct' || method === 'fixed') && <Field label={method === 'pct' ? 'Değişim (%)' : 'Tutar (₺)'}><NumInput value={value} onChange={setValue} /></Field>}
        {method === 'target' && <Field label="Hedef food cost (%)" hint="Boş: her ürün kendi kategorisinin hedefiyle"><NumInput value={targetFc} onChange={setTargetFc} allowEmpty placeholder="kategori hedefi" /></Field>}
        {method !== 'manual' && <Field label="Yuvarlama adımı (₺)" hint="Yukarı yuvarlar. 0 = kapalı"><NumInput value={step} onChange={setStep} allowEmpty /></Field>}
      </div>
      <div className="mt-3 flex flex-wrap gap-5">
        {method !== 'manual' && <Toggle checked={onlyUp} onChange={setOnlyUp} label="Fiyatı düşürme (yalnızca artır)" />}
        <Toggle checked={keepOld} onChange={setKeepOld} label="Mevcut fiyatı 'eski fiyat' olarak sakla" />
        {method !== 'manual' && <Toggle checked={!onlyChanging} onChange={(v) => setOnlyChanging(!v)} label="Değişmeyenleri de göster (elle fiyat girmek için)" />}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        "Yeni fiyat" sütununa istediğiniz fiyatı elle yazabilirsiniz; elle girilen fiyat hesaplananın yerine geçer (yuvarlama ve "fiyatı düşürme" ona uygulanmaz). Tab ile sonraki satıra geçin.
      </p>
      <div className="mt-3 max-h-[45vh] overflow-y-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
        <table className={tableCls}>
          <thead><tr className="text-left text-xs uppercase text-slate-500">
            <th className="w-8 px-3 py-2"><input type="checkbox" title="Tümünü seç / kaldır"
              checked={list.some((x) => x.changes) && list.filter((x) => x.changes).every((x) => !excluded.has(x.pid))}
              onChange={(e) => setExcluded(e.target.checked ? new Set() : new Set(list.filter((x) => x.changes).map((x) => x.pid)))} /></th>
            <th className="px-3 py-2">Ürün</th>
            <th className="px-3 py-2 text-right">Maliyet</th>
            <th className="px-3 py-2 text-right">Mevcut</th>
            {method !== 'manual' && <th className="px-3 py-2 text-right">Hesaplanan</th>}
            <th className="w-40 px-3 py-2 text-right">Yeni fiyat</th>
            <th className="px-3 py-2 text-right">Değişim</th>
            <th className="px-3 py-2 text-right">Yeni FC</th>
          </tr></thead>
          <tbody>
            {list.map(({ r, pid, cur, calc, final, isManual, changes, included }) => {
              const fc = final ? (r.a.cost / (s.priceIncludesVat ? final / (1 + s.salesVatPct / 100) : final)) * 100 : null;
              const ch = final && cur ? ((final - cur) / cur) * 100 : null;
              return (
                <tr key={r.categoryId + pid} className={clsx(!included && 'text-slate-400')}>
                  <td><input type="checkbox" disabled={!changes} checked={included}
                    onChange={() => setExcluded((e) => { const n = new Set(e); n.has(pid) ? n.delete(pid) : n.add(pid); return n; })} /></td>
                  <td>{r.product?.name} <span className="text-xs text-slate-400">{r.categoryName}</span></td>
                  <td className="text-right tabular-nums">{money(r.a.cost)}</td>
                  <td className="text-right tabular-nums">{money(cur, s.currency, 0)}</td>
                  {method !== 'manual' && <td className={clsx('text-right tabular-nums', isManual && 'text-slate-400 line-through')}>{money(calc, s.currency, 0)}</td>}
                  <td>
                    <div className="flex items-center justify-end gap-1">
                      {isManual && method !== 'manual' && (
                        <button type="button" title="Hesaplanan fiyata dön" onClick={() => setManualPrice(pid, calc, calc)} className="shrink-0"><Badge tone="purple">Manuel ×</Badge></button>
                      )}
                      <NumInput compact allowEmpty value={final ?? null} suffix="₺" className="w-28"
                        onChange={(v) => setManualPrice(pid, calc, v)} />
                    </div>
                  </td>
                  <td className="text-right tabular-nums">{ch === null || !changes ? '—' : `${ch > 0 ? '+' : ''}${pct(ch)}`}</td>
                  <td className="text-right tabular-nums">{pct(fc)}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={8} className="py-6 text-center text-slate-500">Değişecek fiyat yok. "Değişmeyenleri de göster" ile fiyatları elle girebilirsiniz.</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function NewMenuModal({ open, onClose, copyFrom, copyName }: { open: boolean; onClose: () => void; copyFrom?: string; copyName?: string }) {
  const [name, setName] = useState('');
  const [copy, setCopy] = useState(true);
  const nav = useNavigate();
  return (
    <Modal open={open} onClose={onClose} title="Yeni menü / şube" size="sm"
      footer={<><Button onClick={onClose}>Vazgeç</Button><Button variant="primary" disabled={!name.trim()} onClick={() => {
        const id = useStore.getState().addMenu(name.trim(), copy && copyFrom ? copyFrom : undefined);
        onClose(); setName(''); nav(`/menuler/${id}`);
      }}>Oluştur</Button></>}>
      <div className="space-y-3">
        <Field label="Menü adı" hint="Ör. Yaz Menüsü, Kadıköy Şube, Paket Servis"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        {copyFrom && <Toggle checked={copy} onChange={setCopy} label={`"${copyName}" menüsündeki ürün ve fiyatları kopyala`} />}
        <p className="text-xs text-slate-500"><Tags className="mr-1 inline h-3.5 w-3.5" />Aynı reçeteler her menüde farklı fiyatla satılabilir. Reçete değişikliği tüm menülere yansır.</p>
      </div>
    </Modal>
  );
}
