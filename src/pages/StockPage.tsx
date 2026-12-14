import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeftRight, ClipboardCheck, Download, FileSpreadsheet, History, PackagePlus, Paperclip, Plus, ShoppingBasket, Trash2, TrendingDown, Wallet } from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { api } from '../lib/api';
import { consumptionOf, fmtStock, inputUnits, subConsumptionOf } from '../lib/stock';
import { fmtDate, money, today, trIncludes, uid } from '../lib/format';
import {
  Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, NumInput, PageHeader, SearchInput, Select, Stat, Tabs, Th, Toggle,
  compare, tableCls, useConfirm, useSort, useToast,
} from '../components/ui';
import type { Ingredient, MoveType, StockMovement, StockRow } from '../types';
import { IngredientPicker, type PickItem } from '../components/IngredientPicker';
import { useBranch, useCurrentBranch } from '../lib/branch';
import { useBranchIngredients, useMinStock } from '../lib/branchStock';
import { downloadStockTemplate, readStockSheet, toLine, type StockUnmatched } from '../lib/stockImport';

export const MOVE_LABEL: Record<MoveType, string> = { sale: 'Satış', purchase: 'Mal girişi', count: 'Sayım farkı', waste: 'Fire', adjust: 'Düzeltme', prep: 'Ara reçete üretimi', transfer: 'Transfer' };
const MOVE_TONE: Record<MoveType, 'slate' | 'green' | 'blue' | 'red' | 'amber'> = { sale: 'slate', purchase: 'green', count: 'blue', waste: 'red', adjust: 'amber', prep: 'slate', transfer: 'blue' };

type K = 'name' | 'group' | 'qty' | 'value' | 'last';

const fmtPk = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? (v === 0 ? '0 pk' : v < 0 ? '> -0,1 pk' : '< 0,1 pk') : `${r.toLocaleString('tr-TR')} pk`;
};

export default function StockPage() {
  const data = useStore();
  const engine = useEngine();
  const toast = useToast();
  const [stock, setStock] = useState<Map<string, StockRow> | null>(null);
  const [tab, setTab] = useState<'status' | 'moves'>('status');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<'all' | 'tracked' | 'low'>(params.get('filtre') === 'low' ? 'low' : 'tracked');
  const [modal, setModal] = useState<null | { kind: 'purchase' | 'waste'; ingredientId?: string } | { kind: 'count' } | { kind: 'transfer' } | { kind: 'history'; ingredientId: string }>(null);
  // minimum stok seçili şubeye özeldir
  const ingredients = useBranchIngredients();
  const otherBranches = useBranch((s) => s.branches.filter((b) => b.active && b.id !== s.current));
  const { sort, toggle } = useSort<K>('name');

  const [subStock, setSubStock] = useState<Map<string, { qty: number; lastMove: string }>>(new Map());
  const load = useCallback(async () => {
    try { setStock(new Map((await api.stock()).map((r) => [r.ingredientId, r]))); } catch (e) { toast((e as Error).message, 'err'); setStock(new Map()); }
    try { setSubStock(new Map((await api.prepStock()).map((r) => [r.subRecipeId, r]))); } catch { setSubStock(new Map()); }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => [...new Set(ingredients.map((i) => i.group))].sort((a, b) => a.localeCompare(b, 'tr')), [ingredients]);
  const rows = useMemo(() => ingredients.map((i) => {
    const s = stock?.get(i.id);
    const qty = s?.qty ?? 0;
    const unitCost = engine.ingredientUnitCost(i.id);
    const low = i.minStock !== null && i.minStock !== undefined && qty < i.minStock;
    return { i, s, qty, value: Math.max(0, qty) * unitCost, low, negative: qty < -1e-9 };
  }), [ingredients, stock, engine]);

  const shown = rows
    .filter((r) => trIncludes(r.i.name, q) && (!group || r.i.group === group))
    .filter((r) => filter === 'all' || (filter === 'tracked' && (r.s || r.i.minStock)) || (filter === 'low' && (r.low || r.negative)))
    .sort((a, b) => {
      const v = (r: typeof a) => ({ name: r.i.name, group: r.i.group, qty: r.qty, value: r.value, last: r.s?.lastMove ?? '' })[sort.key];
      const c = compare(v(a), v(b));
      return sort.dir === 'asc' ? c : -c;
    });

  // ara reçete (hazırlık) stoğu: stokta takip edilen veya stoğu olanlar
  const subRows = data.subRecipes
    .filter((x) => x.stockTracked || subStock.has(x.id))
    .map((x) => { const r = subStock.get(x.id); const qty = r?.qty ?? 0; return { x, qty, last: r?.lastMove ?? '', value: Math.max(0, qty) * engine.subUnitCost(x.id) }; })
    .filter((r) => trIncludes(r.x.name, q))
    .sort((a, b) => a.x.name.localeCompare(b.x.name, 'tr'));
  const total = rows.reduce((a, r) => a + r.value, 0) + subRows.reduce((a, r) => a + r.value, 0);
  const lowCount = rows.filter((r) => r.low).length;
  const negCount = rows.filter((r) => r.negative).length;
  const tracked = rows.filter((r) => r.s).length;

  return (
    <div>
      <PageHeader title="Stok" subtitle="Hammadde stokları satış girişleri, mal girişleri, sayım ve fire kayıtlarıyla güncellenir. Miktarlar temel birimde (g, ml, adet) tutulur."
        actions={<>
          <Link to="/siparis"><Button keepEnabled icon={<ShoppingBasket className="h-4 w-4" />}>Sipariş önerisi</Button></Link>
          {otherBranches.length > 0 && <Button icon={<ArrowLeftRight className="h-4 w-4" />} onClick={() => setModal({ kind: 'transfer' })}>Transfer</Button>}
          <Button icon={<ClipboardCheck className="h-4 w-4" />} onClick={() => setModal({ kind: 'count' })}>Sayım gir</Button>
          <Button icon={<TrendingDown className="h-4 w-4" />} onClick={() => setModal({ kind: 'waste' })}>Fire kaydı</Button>
          <Button variant="primary" icon={<PackagePlus className="h-4 w-4" />} onClick={() => setModal({ kind: 'purchase' })}>Mal girişi</Button>
        </>} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Stok değeri" value={money(total, '₺', 0)} hint="Pozitif stoklar × güncel birim maliyet" icon={<Wallet className="h-4 w-4" />} />
        <Stat label="Takip edilen kalem" value={tracked} hint={`${data.ingredients.length} hammaddeden`} />
        <Stat label="Minimumun altında" value={lowCount} tone={lowCount ? 'warn' : 'good'} icon={<AlertTriangle className="h-4 w-4" />} />
        <Stat label="Eksi stok" value={negCount} tone={negCount ? 'bad' : 'good'} hint={negCount ? 'Sayım veya mal girişi eksik' : undefined} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onChange={setTab} items={[{ value: 'status', label: 'Stok durumu' }, { value: 'moves', label: 'Hareketler' }]} />
        {tab === 'status' && <>
          <SearchInput value={q} onChange={setQ} className="w-60" />
          <Select keepEnabled value={group} onChange={(e) => setGroup(e.target.value)} className="w-52"><option value="">Tüm gruplar</option>{groups.map((g) => <option key={g}>{g}</option>)}{subRows.length > 0 && <option value={SUB_GROUP}>Ara reçeteler</option>}</Select>
          <Tabs value={filter} onChange={setFilter} items={[{ value: 'tracked', label: 'Hareketi olanlar' }, { value: 'low', label: `Uyarılar (${lowCount + negCount})` }, { value: 'all', label: 'Tümü' }]} />
        </>}
      </div>

      {tab === 'moves' ? <MovementsTab onChanged={load} /> : group === SUB_GROUP ? null : (
        <Card padded={false}>
          {stock === null ? <p className="p-8 text-center text-sm text-slate-500">Yükleniyor…</p> : shown.length ? (
            <div className="max-h-[calc(100vh-330px)] overflow-auto">
              <table className={clsx(tableCls, 'min-w-[960px]')}>
                <thead><tr>
                  <Th sortKey="name" sort={sort} onSort={toggle}>Hammadde</Th>
                  <Th sortKey="group" sort={sort} onSort={toggle}>Grup</Th>
                  <Th sortKey="qty" sort={sort} onSort={toggle} align="right">Mevcut stok</Th>
                  <Th align="right">Paket</Th>
                  <Th align="right">Min. stok</Th>
                  <Th sortKey="value" sort={sort} onSort={toggle} align="right">Değer</Th>
                  <Th sortKey="last" sort={sort} onSort={toggle} align="right">Son hareket</Th>
                  <Th></Th>
                </tr></thead>
                <tbody>
                  {shown.map(({ i, s, qty, value, low, negative }) => (
                    <tr key={i.id} className={clsx(negative && 'bg-rose-50/60 dark:bg-rose-950/20', !negative && low && 'bg-amber-50/60 dark:bg-amber-950/20')}>
                      <td><Link to={`/hammaddeler?id=${i.id}`} className="font-medium hover:underline">{i.name}</Link></td>
                      <td className="text-slate-500">{i.group}</td>
                      <td className={clsx('text-right font-semibold tabular-nums', negative && 'text-rose-600')}>
                        {fmtStock(qty, i.unit)}
                        {negative ? <Badge tone="red" className="ml-2">Eksi</Badge> : low ? <Badge tone="amber" className="ml-2">Az</Badge> : null}
                      </td>
                      <td className="text-right tabular-nums text-slate-500">{i.packageSize > 1 ? fmtPk(qty / i.packageSize) : '—'}</td>
                      <td className="w-36"><MinStockInput ing={i} /></td>
                      <td className="text-right tabular-nums">{money(value, '₺', 0)}</td>
                      <td className="text-right text-xs tabular-nums text-slate-500">{s?.lastMove ? fmtDate(s.lastMove) : '—'}</td>
                      <td>
                        <div className="flex justify-end">
                          <IconButton title="Mal girişi" onClick={() => setModal({ kind: 'purchase', ingredientId: i.id })}><Plus className="h-3.5 w-3.5" /></IconButton>
                          <IconButton keepEnabled title="Hareket geçmişi" onClick={() => setModal({ kind: 'history', ingredientId: i.id })}><History className="h-3.5 w-3.5" /></IconButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title={filter === 'tracked' ? 'Henüz stok hareketi yok' : 'Kayıt yok'}>
              {filter === 'tracked' ? <>Başlamak için <b>Sayım gir</b> ile elinizdeki mevcut stokları girin. Sonrasında <Link to="/satis-girisi" className="text-brand-700 underline">satış girişleri</Link> stoktan otomatik düşer.</> : null}
            </EmptyState>
          )}
        </Card>
      )}

      {tab === 'status' && (group === '' || group === SUB_GROUP) && subRows.length > 0 && (
        <Card padded={false} className="mt-4" title={<span className="flex items-center gap-2">Ara reçete (hazırlık) stoğu <Link to="/hazirlik?sekme=stok" className="text-xs font-normal text-brand-700 hover:underline">Üretim / sayım / fire gir →</Link></span>}>
          <div className="overflow-auto">
            <table className={tableCls}>
              <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2">Ara reçete</th><th className="px-3 py-2 text-right">Mevcut stok</th><th className="px-3 py-2 text-right">Değer</th><th className="px-3 py-2 text-right">Son hareket</th>
              </tr></thead>
              <tbody>
                {subRows.map(({ x, qty, value, last }) => (
                  <tr key={x.id} className={clsx(qty < -1e-9 && 'bg-rose-50/60 dark:bg-rose-950/20')}>
                    <td><Link to={`/ara-receteler/${x.id}`} className="font-medium hover:underline">{x.name}</Link></td>
                    <td className={clsx('text-right font-semibold tabular-nums', qty < -1e-9 && 'text-rose-600')}>{fmtStock(qty, x.yieldUnit)}</td>
                    <td className="text-right tabular-nums">{money(value, '₺', 0)}</td>
                    <td className="text-right text-xs tabular-nums text-slate-500">{last ? fmtDate(last) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {modal?.kind === 'purchase' || modal?.kind === 'waste' ? (
        <MoveModal kind={modal.kind} initialIngredient={modal.ingredientId} stock={stock} onClose={() => setModal(null)} onSaved={load} />
      ) : null}
      {modal?.kind === 'transfer' && <TransferModal stock={stock} onClose={() => setModal(null)} onSaved={load} />}
      {modal?.kind === 'count' && <CountModal stock={stock ?? new Map()} groups={groups} onClose={() => setModal(null)} onSaved={load} />}
      {modal?.kind === 'history' && <HistoryModal ingredientId={modal.ingredientId} onClose={() => setModal(null)} onChanged={load} />}
    </div>
  );
}

function MinStockInput({ ing }: { ing: Ingredient }) {
  const units = inputUnits(ing).filter((u) => !u.label.startsWith('paket'));
  const u = units[0];
  const toast = useToast();
  const branchName = useCurrentBranch()?.name;
  return (
    <span title={branchName ? `${branchName} şubesinin minimum stoğu (diğer şubeleri etkilemez)` : undefined}>
      <NumInput compact allowEmpty value={ing.minStock !== null && ing.minStock !== undefined ? ing.minStock / u.factor : null} digits={3} suffix={u.label}
        onChange={(v) => { useMinStock.getState().set(ing.id, v === null ? null : v * u.factor).catch((e) => toast((e as Error).message, 'err')); }} />
    </span>
  );
}

// ---------------------------------------------------------- mal girişi / fire
interface MoveRow { key: string; ingredientId: string; qty: number | null; unitIdx: number; price: number | null }
interface ProductRow { key: string; productId: string; qty: number | null }
interface SubRow { key: string; subRecipeId: string; qty: number | null }

/** Ürün seçici için liste: reçetesi olan aktif ürünler, menü kategorisine göre gruplu */
function useProductPickItems(): PickItem[] {
  const products = useStore((s) => s.products);
  const menus = useStore((s) => s.menus);
  return useMemo(() => {
    const cat = new Map<string, string>();
    menus.forEach((m) => m.categories.forEach((c) => c.items.forEach((it) => { if (!cat.has(it.productId)) cat.set(it.productId, c.name); })));
    return products.filter((p) => !p.archived && p.lines.length).map((p) => ({ id: p.id, name: p.name, group: cat.get(p.id) ?? 'Menüde değil' }));
  }, [products, menus]);
}

function MoveModal({ kind, initialIngredient, stock, onClose, onSaved }: { kind: 'purchase' | 'waste'; initialIngredient?: string; stock: Map<string, StockRow> | null; onClose: () => void; onSaved: () => void }) {
  const ingredients = useStore((s) => s.ingredients);
  const suppliers = useStore((s) => s.suppliers);
  const engine = useEngine();
  const toast = useToast();
  const productItems = useProductPickItems();
  const subRecipes = useStore((s) => s.subRecipes);
  const subItems = useMemo<PickItem[]>(() => subRecipes.filter((x) => x.lines.length)
    .map((x) => ({ id: x.id, name: x.name, group: x.stockTracked ? 'Stokta takip edilen (hazırlık stoğundan düşer)' : 'Takip edilmeyen (hammaddeleri düşer)' })), [subRecipes]);
  const stockQty = useMemo(() => new Map([...(stock ?? new Map<string, StockRow>()).values()].map((r) => [r.ingredientId, r.qty])), [stock]);
  const newRow = (id = ''): MoveRow => ({ key: uid('m'), ingredientId: id, qty: null, unitIdx: 0, price: ingredients.find((i) => i.id === id)?.packagePrice ?? null });
  const newProductRow = (): ProductRow => ({ key: uid('p'), productId: '', qty: null });
  const [rows, setRows] = useState<MoveRow[]>([newRow(initialIngredient)]);
  const [productRows, setProductRows] = useState<ProductRow[]>([newProductRow()]);
  const newSubRow = (): SubRow => ({ key: uid('s'), subRecipeId: '', qty: null });
  const [subRows, setSubRows] = useState<SubRow[]>([newSubRow()]);
  const [mode, setMode] = useState<'ingredient' | 'product' | 'sub'>('ingredient');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [updatePrice, setUpdatePrice] = useState(true);
  const [saving, setSaving] = useState(false);
  const [unmatched, setUnmatched] = useState<StockUnmatched[]>([]);
  const [multiDate, setMultiDate] = useState<string[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const upd = (key: string, p: Partial<MoveRow>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const updP = (key: string, p: Partial<ProductRow>) => setProductRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const purchase = kind === 'purchase';
  const byProduct = !purchase && mode === 'product';
  const bySub = !purchase && mode === 'sub';
  const updS = (key: string, p: Partial<SubRow>) => setSubRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const supplier = suppliers.find((x) => x.id === supplierId);
  const sortedSuppliers = useMemo(() => [...suppliers].sort((a, b) => a.name.localeCompare(b.name, 'tr')), [suppliers]);
  // fatura no girilip tarih boş bırakılırsa giriş tarihi fatura tarihi sayılır
  const effInvoiceDate = invoiceDate || (invoiceNo.trim() ? date : '');
  const invoiceDateBad = !!invoiceDate && invoiceDate > date;

  // Excel'den toplu yükleme: eşleşenler listeye eklenir (boş satırların yerine), eşleşmeyenler aşağıda elle eşlenir
  const addLines = (lines: { ingredientId: string; qty: number; unitIdx: number; price: number | null }[]) =>
    setRows((r) => [...r.filter((x) => x.ingredientId), ...lines.map((l) => ({ key: uid('m'), ...l }))]);
  const onExcel = async (file?: File) => {
    if (!file) return;
    try {
      const r = await readStockSheet(file, ingredients);
      setMultiDate(null);
      if (r.dates.length > 1) { setMultiDate(r.dates); return; }
      if (!r.read) { toast('Dosyada miktarı girilmiş satır bulunamadı. "Hammadde" ve "Miktar" sütunları olmalı.', 'err'); return; }
      if (r.dates.length === 1 && r.dates[0] <= today()) setDate(r.dates[0]);
      addLines(r.matched);
      setUnmatched(r.unmatched);
      toast(`${r.matched.length} kalem eklendi${r.unmatched.length ? `; ${r.unmatched.length} ad eşleşmedi, aşağıdan seçin` : ''}`, r.matched.length ? 'ok' : 'err');
    } catch (e) {
      toast(`Dosya okunamadı: ${(e as Error).message}`, 'err');
    }
  };
  const sortedIngredients = useMemo(() => [...ingredients].sort((a, b) => a.name.localeCompare(b.name, 'tr')), [ingredients]);

  const { confirm, dialog } = useConfirm();
  const ready = rows.filter((r) => r.ingredientId && r.qty && r.qty > 0);
  const readyProducts = productRows.filter((r) => r.productId && r.qty && r.qty > 0);
  // ürün bazlı firede her ürünün reçeteden açılan hammadde tüketimi
  const productUse = useMemo(() => readyProducts.map((r) => ({ row: r, use: consumptionOf(engine, r.productId, r.qty!) })), [readyProducts, engine]);
  const productTotal = useMemo(() => {
    const acc = new Map<string, number>();
    productUse.forEach(({ use }) => use.forEach((q, id) => acc.set(id, (acc.get(id) ?? 0) + q)));
    return [...acc.entries()].map(([id, q]) => ({ ing: engine.ingredient(id)!, q })).filter((x) => x.ing).sort((a, b) => a.ing.name.localeCompare(b.ing.name, 'tr'));
  }, [productUse, engine]);
  const productCost = readyProducts.reduce((a, r) => a + engine.productCost(r.productId) * r.qty!, 0);
  // ara reçete firesi: takip edilen hazırlık stoğundan, takip edilmeyenin hammaddeleri stoktan düşer
  const readySubs = subRows.filter((r) => r.subRecipeId && r.qty && r.qty > 0 && engine.sub(r.subRecipeId));
  const subUse = useMemo(() => readySubs.map((r) => {
    const sub = engine.sub(r.subRecipeId)!;
    return { row: r, sub, tracked: !!sub.stockTracked, use: sub.stockTracked ? new Map<string, number>() : subConsumptionOf(engine, sub.id, r.qty!) };
  }), [readySubs, engine]);
  const subTotal = useMemo(() => {
    const acc = new Map<string, number>();
    subUse.forEach(({ use }) => use.forEach((q, id) => acc.set(id, (acc.get(id) ?? 0) + q)));
    return [...acc.entries()].map(([id, q]) => ({ ing: engine.ingredient(id)!, q })).filter((x) => x.ing).sort((a, b) => a.ing.name.localeCompare(b.ing.name, 'tr'));
  }, [subUse, engine]);
  const subCost = readySubs.reduce((a, r) => a + engine.subUnitCost(r.subRecipeId) * r.qty!, 0);
  const count = bySub ? readySubs.length : byProduct ? readyProducts.length : ready.length;
  const canSave = bySub ? subUse.some((x) => x.tracked || x.use.size > 0) : byProduct ? productTotal.length > 0 : ready.length > 0;

  const saveSubs = async () => {
    const ok = await confirm(<div className="space-y-2">
      <p><b>{fmtDate(date)}</b> tarihli ara reçete firesi kaydedilsin mi?</p>
      <ul className="list-disc pl-5">{subUse.map(({ row, sub, tracked, use }) => <li key={row.key}>{sub.name}: −{fmtStock(row.qty!, sub.yieldUnit)} {tracked ? '(hazırlık stoğundan düşer)' : `(${use.size} hammadde stoktan düşer)`}</li>)}</ul>
      <p className="text-xs text-slate-500">Stok hareketleri hemen veritabanına yazılır. Toplam fire maliyeti {money(subCost)}.</p>
    </div>, { title: 'Fire kaydını kaydet', okLabel: 'Kaydet', tone: 'primary' });
    if (!ok) return;
    setSaving(true);
    try {
      const tracked = subUse.filter((x) => x.tracked);
      if (tracked.length) await api.prepWaste({ date, note: note.trim() || 'Fire', items: tracked.map((x) => ({ subRecipeId: x.sub.id, qty: x.row.qty! })) });
      type NewMove = Parameters<typeof api.addMovements>[0][number];
      const list = subUse.filter((x) => !x.tracked).flatMap(({ row, sub, use }) => [...use.entries()].filter(([, q]) => q > 0).map(([ingredientId, q]): NewMove => ({
        date, type: 'waste', ingredientId, qty: -Math.round(q * 1e6) / 1e6, unitPrice: null,
        note: note.trim() ? `${note.trim()} (ara reçete firesi: ${sub.name} ${fmtStock(row.qty!, sub.yieldUnit)})` : `Ara reçete firesi: ${sub.name} ${fmtStock(row.qty!, sub.yieldUnit)}`,
      })));
      if (list.length) await api.addMovements(list);
      toast(`${subUse.length} ara reçetenin firesi kaydedildi`);
      onSaved();
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally { setSaving(false); }
  };

  const save = async () => {
    if (bySub) return saveSubs();
    const lines = byProduct
      ? productUse.map(({ row, use }) => `${engine.product(row.productId)?.name}: ${row.qty!.toLocaleString('tr-TR')} porsiyon (${use.size} hammadde, maliyet ${money(engine.productCost(row.productId) * row.qty!)})`)
      : ready.map((r) => {
        const ing = ingredients.find((i) => i.id === r.ingredientId)!;
        const u = inputUnits(ing)[r.unitIdx];
        return `${ing.name}: ${purchase ? '+' : '−'}${r.qty!.toLocaleString('tr-TR')} ${u?.label.split(' ')[0] ?? ing.unit}${purchase && r.price !== ing.packagePrice && updatePrice ? ` (yeni paket fiyatı ${money(r.price)})` : ''}`;
      });
    const ok = await confirm(<div className="space-y-2">
      <p><b>{fmtDate(date)}</b> tarihli {purchase ? 'mal girişi' : byProduct ? 'ürün firesi' : 'fire kaydı'} kaydedilsin mi?</p>
      {purchase && (supplier || invoiceNo.trim()) && <p className="text-sm">{supplier && <>Tedarikçi: <b>{supplier.name}</b></>}{supplier && invoiceNo.trim() && ' · '}{invoiceNo.trim() && <>Fatura: <b>{invoiceNo.trim()}</b> ({fmtDate(effInvoiceDate)})</>}</p>}
      <ul className="list-disc pl-5">{lines.map((l, k) => <li key={k}>{l}</li>)}</ul>
      <p className="text-xs text-slate-500">Stok hareketleri hemen veritabanına yazılır.{byProduct ? ' Hammaddeler reçetedeki miktarlarla stoktan düşer.' : ''}{purchase && updatePrice ? ' Fiyat değişiklikleri ayrıca alttaki Kaydet ile onaylanır.' : ''}</p>
    </div>, { title: purchase ? 'Mal girişini kaydet' : 'Fire kaydını kaydet', okLabel: 'Kaydet', tone: 'primary' });
    if (!ok) return;
    setSaving(true);
    try {
      type NewMove = Parameters<typeof api.addMovements>[0][number];
      let list: NewMove[];
      if (byProduct) {
        list = productUse.flatMap(({ row, use }) => {
          const batchId = uid('fire');
          const name = engine.product(row.productId)?.name ?? '';
          return [...use.entries()].filter(([, q]) => q > 0).map(([ingredientId, q]): NewMove => ({
            date, type: 'waste', ingredientId, qty: -Math.round(q * 1e6) / 1e6, unitPrice: null,
            note: note.trim() || `Ürün firesi: ${name}`, productId: row.productId, productQty: row.qty, batchId,
          }));
        });
      } else {
        list = ready.map((r): NewMove => {
          const ing = ingredients.find((i) => i.id === r.ingredientId)!;
          const f = inputUnits(ing)[r.unitIdx]?.factor ?? 1;
          const q = r.qty! * f;
          return {
            date, type: kind as MoveType, ingredientId: ing.id, qty: purchase ? q : -q, unitPrice: purchase ? r.price : null, note,
            ...(purchase ? { supplierId: supplierId || null, invoiceNo: invoiceNo.trim() || null, invoiceDate: effInvoiceDate || null } : {}),
          };
        });
      }
      await api.addMovements(list);
      const priceNote = note || [supplier?.name, invoiceNo.trim() && `Fatura ${invoiceNo.trim()}`].filter(Boolean).join(' · ') || 'Mal girişi';
      if (purchase && updatePrice) {
        const st = useStore.getState();
        ready.forEach((r) => {
          const ing = ingredients.find((i) => i.id === r.ingredientId)!;
          if (r.price && r.price !== ing.packagePrice) st.setIngredientPrice(ing.id, r.price, priceNote, date);
        });
      }
      const priceChanged = purchase && updatePrice && ready.some((r) => r.price !== ingredients.find((i) => i.id === r.ingredientId)!.packagePrice);
      toast(priceChanged ? `${list.length} kalem stoğa işlendi. Fiyat güncellemeleri Kaydet ile onaylanmayı bekliyor.`
        : byProduct ? `${readyProducts.length} ürünün firesi kaydedildi (${list.length} hammadde)` : `${list.length} kalem kaydedildi`);
      onSaved();
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} title={purchase ? 'Mal girişi' : 'Fire / zayi kaydı'} size="xl" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!canSave || saving || invoiceDateBad} onClick={save}>{saving ? 'Kaydediliyor…' : bySub ? `${count} ara reçetenin firesini kaydet` : byProduct ? `${count} ürünün firesini kaydet` : `${count} kalemi kaydet`}</Button>
    </>}>
      {purchase ? (
        <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[150px_1fr_170px_150px]">
          <Field label="Giriş tarihi"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Tedarikçi">
            <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">— Seçilmedi —</option>
              {sortedSuppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          </Field>
          <Field label="Fatura no"><Input value={invoiceNo} maxLength={100} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="ör. ABC2026000123" /></Field>
          <Field label="Fatura tarihi" hint={invoiceDateBad ? <span className="text-rose-600">Giriş tarihinden sonra olamaz</span> : invoiceNo.trim() && !invoiceDate ? 'Boşsa giriş tarihi kullanılır' : undefined}>
            <Input type="date" value={invoiceDate} max={date} onChange={(e) => setInvoiceDate(e.target.value)} />
          </Field>
          <Field label="Not" className="sm:col-span-2 lg:col-span-4"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ör. Eksik gelen kalem, iade" /></Field>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Tabs value={mode} onChange={setMode} items={[{ value: 'ingredient', label: 'Hammadde bazlı' }, { value: 'product', label: 'Ürün bazlı (reçeteden)' }, { value: 'sub', label: 'Ara reçete bazlı' }]} />
            <span className="text-xs text-slate-500">{bySub ? 'Atılan ara reçeteyi (sos, hamur…) seçin. Stokta takip ediliyorsa hazırlık stoğundan, edilmiyorsa reçetesindeki hammaddeler stoktan düşer.' : byProduct ? 'Hazırlanıp atılan ürünü seçin; reçetedeki hammaddeler stoktan düşer.' : 'Bozulan, dökülen hammaddeyi doğrudan seçin.'}</span>
          </div>
          <div className="mb-3 grid gap-3 sm:grid-cols-[160px_1fr]">
            <Field label="Tarih"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Not"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={byProduct ? 'ör. Yanlış sipariş, iade edilen tabak' : 'ör. Bozulan ürün, düşen tabak'} /></Field>
          </div>
        </>
      )}
      {bySub ? (
        <>
          <table className={tableCls}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Ara reçete</th><th className="w-40 px-3 py-2 text-right">Miktar</th><th className="w-36 px-3 py-2 text-right">Maliyet</th><th className="w-10"></th>
            </tr></thead>
            <tbody>
              {subRows.map((r) => {
                const sub = r.subRecipeId ? engine.sub(r.subRecipeId) : undefined;
                return (
                  <tr key={r.key}>
                    <td>
                      <IngredientPicker value={r.subRecipeId} ingredients={subItems} noun="ara reçete" placeholder="Ara reçete ara…" autoFocus={!r.subRecipeId}
                        onChange={(id) => updS(r.key, { subRecipeId: id })} />
                      {sub && <p className="mt-0.5 px-1 text-xs text-slate-500">
                        {sub.stockTracked ? <Badge tone="blue">Hazırlık stoğundan düşer</Badge> : <Badge tone="slate">Hammaddeleri düşer</Badge>}
                        <span className="ml-2">Birim maliyet: {money(engine.subUnitCost(sub.id))} / {sub.yieldUnit}{sub.yieldQty ? ` · 1 parti = ${fmtStock(sub.yieldQty, sub.yieldUnit)}` : ''}</span>
                      </p>}
                    </td>
                    <td><NumInput compact allowEmpty value={r.qty} digits={3} suffix={sub?.yieldUnit} onChange={(v) => updS(r.key, { qty: v })} /></td>
                    <td className="text-right tabular-nums text-slate-600 dark:text-slate-300">{sub && r.qty ? money(engine.subUnitCost(sub.id) * r.qty) : '—'}</td>
                    <td><IconButton title="Kaldır" onClick={() => setSubRows(subRows.length > 1 ? subRows.filter((x) => x.key !== r.key) : [newSubRow()])}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setSubRows([...subRows, newSubRow()])}>Satır ekle</Button>
            {subCost > 0 && <span className="text-sm">Toplam fire maliyeti: <b className="tabular-nums">{money(subCost)}</b></span>}
          </div>
          {readySubs.length > 0 && (
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/50">
              <p className="mb-2 font-medium">Stoktan düşülecekler</p>
              <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                {subUse.filter((x) => x.tracked).map(({ row, sub }) => (
                  <li key={row.key} className="flex justify-between gap-3"><span className="truncate">{sub.name} <span className="text-xs text-slate-500">(hazırlık stoğu)</span></span><span className="shrink-0 tabular-nums text-rose-600">−{fmtStock(row.qty!, sub.yieldUnit)}</span></li>
                ))}
                {subTotal.map(({ ing, q }) => (
                  <li key={ing.id} className="flex justify-between gap-3"><span className="truncate">{ing.name}</span><span className="shrink-0 tabular-nums text-rose-600">−{fmtStock(q, ing.unit)}</span></li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : byProduct ? (
        <>
          <table className={tableCls}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Ürün</th><th className="w-32 px-3 py-2 text-right">Porsiyon</th><th className="w-36 px-3 py-2 text-right">Maliyet</th><th className="w-10"></th>
            </tr></thead>
            <tbody>
              {productRows.map((r) => {
                const p = r.productId ? engine.product(r.productId) : undefined;
                return (
                  <tr key={r.key}>
                    <td>
                      <IngredientPicker value={r.productId} ingredients={productItems} noun="ürün" placeholder="Ürün ara…" autoFocus={!r.productId}
                        onChange={(id) => updP(r.key, { productId: id })} />
                      {p && <p className="mt-0.5 px-1 text-xs text-slate-500">Porsiyon maliyeti: {money(engine.productCost(p.id))}</p>}
                    </td>
                    <td><NumInput compact allowEmpty value={r.qty} digits={2} onChange={(v) => updP(r.key, { qty: v })} /></td>
                    <td className="text-right tabular-nums text-slate-600 dark:text-slate-300">{p && r.qty ? money(engine.productCost(p.id) * r.qty) : '—'}</td>
                    <td><IconButton title="Kaldır" onClick={() => setProductRows(productRows.length > 1 ? productRows.filter((x) => x.key !== r.key) : [newProductRow()])}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setProductRows([...productRows, newProductRow()])}>Satır ekle</Button>
            {productCost > 0 && <span className="text-sm">Toplam fire maliyeti: <b className="tabular-nums">{money(productCost)}</b></span>}
          </div>
          {readyProducts.length > 0 && (
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/50">
              <p className="mb-2 font-medium">Stoktan düşülecek hammaddeler</p>
              {productTotal.length ? (
                <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  {productTotal.map(({ ing, q }) => (
                    <li key={ing.id} className="flex justify-between gap-3"><span className="truncate">{ing.name}</span><span className="shrink-0 tabular-nums text-rose-600">−{fmtStock(q, ing.unit)}</span></li>
                  ))}
                </ul>
              ) : <p className="text-xs text-slate-500">Seçilen ürünlerin reçetesinde hammadde yok.</p>}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-xs text-slate-500">Çok kalem için: <b>Şablon</b>'u indirip miktarları doldurun, <b>Excel'den yükle</b> ile getirin (Hammadde ve Miktar sütunları yeterli; Birim{purchase ? ', Paket fiyatı' : ''}, Barkod ve Tarih isteğe bağlı).</span>
            <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} title="Hammaddelerle dolu, miktar sütunu boş Excel şablonu" onClick={() => downloadStockTemplate(ingredients, purchase)}>Şablon</Button>
            <Button size="sm" icon={<FileSpreadsheet className="h-3.5 w-3.5" />} onClick={() => fileRef.current?.click()}>Excel'den yükle</Button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label={purchase ? 'Mal girişi Excel dosyası' : 'Fire Excel dosyası'} onChange={(e) => { void onExcel(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {multiDate && (
            <div className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              Dosyada {multiDate.length} farklı tarih var ({fmtDate(multiDate[0])} – {fmtDate(multiDate[multiDate.length - 1])}). Burada tek tarihli kayıt yapılır; dosyayı günlere bölüp ayrı ayrı yükleyin.
              <button className="ml-2 text-xs underline" onClick={() => setMultiDate(null)}>Kapat</button>
            </div>
          )}
          {unmatched.length > 0 && (
            <div className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="font-medium">Eşleşmeyen {unmatched.length} ad: hammaddeyi seçin veya atlayın</p>
                <button className="text-xs underline" onClick={() => setUnmatched([])}>Hepsini atla</button>
              </div>
              <div className="space-y-1.5">
                {unmatched.map((u) => (
                  <div key={`${u.name}|${u.qty}|${u.unit}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1 truncate" title={u.name}>{u.name} <span className="tabular-nums text-amber-700 dark:text-amber-400">× {u.qty.toLocaleString('tr-TR')}{u.unit ? ` ${u.unit}` : ''}</span></span>
                    <Select className="h-8 w-full text-xs sm:w-64" aria-label={`${u.name} için hammadde`} value="" onChange={(e) => {
                      const ing = ingredients.find((i) => i.id === e.target.value);
                      if (!ing) return;
                      addLines([toLine(ing, u.qty, u.unit, u.price)]);
                      setUnmatched((l) => l.filter((x) => x !== u));
                    }}>
                      <option value="">Hammadde seç…</option>
                      {sortedIngredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </Select>
                    <button className="text-xs underline" onClick={() => setUnmatched((l) => l.filter((x) => x !== u))}>Atla</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="overflow-x-auto">
          <table className={tableCls}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Hammadde</th><th className="w-32 px-3 py-2 text-right">Miktar</th><th className="w-44 px-3 py-2">Birim</th>
              {purchase && <th className="w-36 px-3 py-2 text-right">Paket fiyatı</th>}<th className="w-10"></th>
            </tr></thead>
            <tbody>
              {rows.map((r) => {
                const ing = ingredients.find((i) => i.id === r.ingredientId);
                const units = ing ? inputUnits(ing) : [];
                return (
                  <tr key={r.key}>
                    <td>
                      <IngredientPicker value={r.ingredientId} ingredients={ingredients} stock={stockQty} autoFocus={!r.ingredientId}
                        onChange={(id) => upd(r.key, { ingredientId: id, unitIdx: 0, price: ingredients.find((i) => i.id === id)?.packagePrice ?? null })} />
                      {ing && <p className="mt-0.5 px-1 text-xs text-slate-500">Mevcut: {fmtStock(stockQty.get(ing.id) ?? 0, ing.unit)} · Paket: {fmtStock(ing.packageSize, ing.unit)}</p>}
                    </td>
                    <td><NumInput compact allowEmpty value={r.qty} digits={3} onChange={(v) => upd(r.key, { qty: v })} /></td>
                    <td><Select className="h-8" value={r.unitIdx} disabled={!ing} onChange={(e) => upd(r.key, { unitIdx: Number(e.target.value) })}>{units.map((u, k) => <option key={k} value={k}>{u.label}</option>)}</Select></td>
                    {purchase && <td><NumInput compact allowEmpty value={r.price} suffix="₺" onChange={(v) => upd(r.key, { price: v })} /></td>}
                    <td><IconButton title="Kaldır" onClick={() => setRows(rows.length > 1 ? rows.filter((x) => x.key !== r.key) : [newRow()])}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setRows([...rows, newRow()])}>Satır ekle</Button>
            {purchase && <Toggle checked={updatePrice} onChange={setUpdatePrice} label="Farklı paket fiyatlarını hammadde fiyatına işle (fiyat geçmişine eklenir)" />}
          </div>
        </>
      )}
      {dialog}
    </Modal>
  );
}

// ----------------------------------------------------------------- transfer
function TransferModal({ stock, onClose, onSaved }: { stock: Map<string, StockRow> | null; onClose: () => void; onSaved: () => void }) {
  const ingredients = useStore((s) => s.ingredients);
  const { branches, current } = useBranch();
  const targets = branches.filter((b) => b.active && b.id !== current);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const stockQty = useMemo(() => new Map([...(stock ?? new Map<string, StockRow>()).values()].map((r) => [r.ingredientId, r.qty])), [stock]);
  const newRow = (): MoveRow => ({ key: uid('t'), ingredientId: '', qty: null, unitIdx: 0, price: null });
  const [rows, setRows] = useState<MoveRow[]>([newRow()]);
  const [to, setTo] = useState(targets[0]?.id ?? '');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const upd = (key: string, p: Partial<MoveRow>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const ready = rows.filter((r) => r.ingredientId && r.qty && r.qty > 0);
  const fromName = branches.find((b) => b.id === current)?.name ?? '';
  const toName = targets.find((b) => b.id === to)?.name ?? '';
  const save = async () => {
    const list = ready.map((r) => { const ing = ingredients.find((i) => i.id === r.ingredientId)!; return { ing, qty: r.qty! * (inputUnits(ing)[r.unitIdx]?.factor ?? 1) }; });
    if (!(await confirm(<div className="space-y-2"><p><b>{fromName}</b> → <b>{toName}</b> · {fmtDate(date)}</p>
      <ul className="list-disc pl-5">{list.map((x) => <li key={x.ing.id}>{x.ing.name}: {fmtStock(x.qty, x.ing.unit)}</li>)}</ul>
      <p className="text-xs text-slate-500">Bu şubenin stoğundan düşer, hedef şubenin stoğuna girer.</p></div>, { title: 'Transferi kaydet', okLabel: 'Kaydet', tone: 'primary' }))) return;
    setSaving(true);
    try {
      await api.transfer({ date, toBranch: to, note, items: list.map((x) => ({ ingredientId: x.ing.id, qty: Math.round(x.qty * 1e6) / 1e6 })) });
      toast(`${list.length} kalem ${toName} şubesine transfer edildi`);
      onSaved(); onClose();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title="Şubeler arası transfer" size="xl" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!ready.length || !to || saving} onClick={save}>{saving ? 'Kaydediliyor…' : `${ready.length} kalemi gönder`}</Button>
    </>}>
      <div className="mb-3 grid gap-3 sm:grid-cols-[150px_200px_1fr]">
        <Field label="Tarih"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={`${fromName} →`}><Select value={to} onChange={(e) => setTo(e.target.value)}>{targets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        <Field label="Not"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ör. Hafta sonu takviyesi" /></Field>
      </div>
      <table className={tableCls}>
        <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="px-3 py-2">Hammadde</th><th className="w-32 px-3 py-2 text-right">Miktar</th><th className="w-44 px-3 py-2">Birim</th><th className="w-10"></th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const ing = ingredients.find((i) => i.id === r.ingredientId);
            return (
              <tr key={r.key}>
                <td>
                  <IngredientPicker value={r.ingredientId} ingredients={ingredients} stock={stockQty} autoFocus={!r.ingredientId} onChange={(id) => upd(r.key, { ingredientId: id, unitIdx: 0 })} />
                  {ing && <p className="mt-0.5 px-1 text-xs text-slate-500">Bu şubede: {fmtStock(stockQty.get(ing.id) ?? 0, ing.unit)}</p>}
                </td>
                <td><NumInput compact allowEmpty value={r.qty} digits={3} onChange={(v) => upd(r.key, { qty: v })} /></td>
                <td><Select className="h-8" value={r.unitIdx} disabled={!ing} onChange={(e) => upd(r.key, { unitIdx: Number(e.target.value) })}>{(ing ? inputUnits(ing) : []).map((u, k) => <option key={k} value={k}>{u.label}</option>)}</Select></td>
                <td><IconButton title="Kaldır" onClick={() => setRows(rows.length > 1 ? rows.filter((x) => x.key !== r.key) : [newRow()])}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Button size="sm" className="mt-3" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setRows([...rows, newRow()])}>Satır ekle</Button>
      {dialog}
    </Modal>
  );
}

// ----------------------------------------------------------------- sayım
const SUB_GROUP = '__sub';
/** Ara reçete sayım birimi: g → kg, ml → lt */
const subUnit = (u: string) => (u === 'g' ? { label: 'kg', factor: 1000 } : u === 'ml' ? { label: 'lt', factor: 1000 } : { label: u, factor: 1 });

/** Sayım satırı: hammadde (i:id) veya ara reçete (s:id) */
interface CountItem { key: string; kind: 'ing' | 'sub'; id: string; name: string; group: string; unit: string; cur: number; input: { label: string; factor: number }; tracked: boolean }

function CountModal({ stock, groups, onClose, onSaved }: { stock: Map<string, StockRow>; groups: string[]; onClose: () => void; onSaved: () => void }) {
  const ingredients = useStore((s) => s.ingredients);
  const subs = useStore((s) => s.subRecipes);
  const toast = useToast();
  const [group, setGroup] = useState('');
  const [q, setQ] = useState('');
  const [date, setDate] = useState(today());
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const [saving, setSaving] = useState(false);
  const [subStock, setSubStock] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    api.prepStock().then((r) => setSubStock(new Map(r.map((x) => [x.subRecipeId, x.qty])))).catch(() => setSubStock(new Map()));
  }, []);
  const unitOf = (i: Ingredient) => inputUnits(i).filter((u) => !u.label.startsWith('paket'))[0];

  const items = useMemo<CountItem[]>(() => [
    ...ingredients.map((i) => ({ key: `i:${i.id}`, kind: 'ing' as const, id: i.id, name: i.name, group: i.group, unit: i.unit, cur: stock.get(i.id)?.qty ?? 0, input: unitOf(i), tracked: true })),
    ...subs.map((x) => ({ key: `s:${x.id}`, kind: 'sub' as const, id: x.id, name: x.name, group: SUB_GROUP, unit: x.yieldUnit, cur: subStock.get(x.id) ?? 0, input: subUnit(x.yieldUnit), tracked: !!x.stockTracked })),
  ], [ingredients, subs, stock, subStock]); // eslint-disable-line react-hooks/exhaustive-deps
  const byKey = new Map(items.map((x) => [x.key, x]));
  const list = items.filter((x) => (!group || x.group === group) && trIncludes(x.name, q))
    .sort((a, b) => Number(a.kind === 'sub') - Number(b.kind === 'sub') || a.name.localeCompare(b.name, 'tr'));
  const entered = Object.entries(counts).filter(([k, v]) => v !== null && v !== undefined && byKey.get(k)?.tracked) as [string, number][];
  const { confirm, dialog } = useConfirm();

  return (
    <Modal open onClose={onClose} title="Stok sayımı" size="xl" footer={<>
      <span className="mr-auto text-sm text-slate-500">{entered.length} kalem sayıldı. Boş bırakılanlar değişmez.</span>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!entered.length || saving} onClick={async () => {
        const diffs = entered.map(([k, v]) => { const x = byKey.get(k)!; return { x, d: v * x.input.factor - x.cur }; }).filter((y) => Math.abs(y.d) > 1e-9);
        if (!diffs.length) { toast('Sayılan miktarlar sistemdekiyle aynı; kaydedilecek fark yok'); return; }
        const ok = await confirm(<div className="space-y-2">
          <p><b>{fmtDate(date)}</b> tarihli sayım kaydedilsin mi? {diffs.length} kalemde fark stoğa işlenecek:</p>
          <ul className="max-h-60 list-disc overflow-auto pl-5">{diffs.map(({ x, d }) => <li key={x.key}>{x.kind === 'sub' ? 'Ara reçete: ' : ''}{x.name}: {d > 0 ? '+' : ''}{fmtStock(d, x.unit)}</li>)}</ul>
        </div>, { title: 'Sayımı kaydet', okLabel: 'Kaydet', tone: 'primary' });
        if (!ok) return;
        setSaving(true);
        try {
          const ingCounts = entered.filter(([k]) => byKey.get(k)!.kind === 'ing').map(([k, v]) => { const x = byKey.get(k)!; return { ingredientId: x.id, counted: v * x.input.factor }; });
          const subCounts = entered.filter(([k]) => byKey.get(k)!.kind === 'sub').map(([k, v]) => { const x = byKey.get(k)!; return { subRecipeId: x.id, counted: v * x.input.factor }; });
          let added = 0;
          if (ingCounts.length) added += (await api.stockCount({ date, note: 'Sayım', counts: ingCounts })).added;
          if (subCounts.length) added += (await api.prepCount({ date, counts: subCounts })).added;
          toast(`Sayım kaydedildi; ${added} kalemde fark işlendi`);
          onSaved(); onClose();
        } catch (e) { toast((e as Error).message, 'err'); } finally { setSaving(false); }
      }}>Sayımı kaydet</Button>
    </>}>
      <p className="mb-3 text-sm text-slate-500">Raftaki gerçek miktarı girin. Sistemdeki stokla arasındaki fark "sayım farkı" olarak kaydedilir. İlk kullanımda tüm stoklarınızı bu şekilde girin. Stokta takip edilen hazır ara reçeteler (sos, hamur…) <b>Ara reçeteler</b> grubunda sayılır.</p>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Field label="Sayım tarihi"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="w-40" /></Field>
        <Field label="Grup"><Select value={group} onChange={(e) => setGroup(e.target.value)} className="w-56">
          <option value="">Tüm gruplar</option>
          {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          {subs.length > 0 && <option value={SUB_GROUP}>Ara reçeteler ({subs.length})</option>}
        </Select></Field>
        <SearchInput value={q} onChange={setQ} className="w-56" />
      </div>
      <div className="max-h-[50vh] overflow-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
        <table className={tableCls}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">Kalem</th><th className="px-3 py-2 text-right">Sistemde</th><th className="w-44 px-3 py-2 text-right">Sayılan</th><th className="px-3 py-2 text-right">Fark</th>
          </tr></thead>
          <tbody>
            {list.map((x) => {
              const c = counts[x.key];
              const diff = c !== null && c !== undefined ? c * x.input.factor - x.cur : null;
              return (
                <tr key={x.key}>
                  <td className="font-medium">
                    {x.name}
                    {x.kind === 'sub' && <span className="ml-2"><Badge tone="blue">Ara reçete</Badge></span>}
                    {x.kind === 'sub' && !x.tracked && <p className="text-xs font-normal text-slate-400">
                      Stokta takip edilmiyor: kendi stoğu yok, satışta hammaddeleri düşer. Saymak için ara reçetede <Link to={`/ara-receteler/${x.id}`} className="text-brand-700 hover:underline">Stokta takip et</Link>'i açın.
                    </p>}
                  </td>
                  <td className="text-right tabular-nums text-slate-500">{fmtStock(x.cur, x.unit)}</td>
                  <td><NumInput compact allowEmpty value={x.tracked ? c ?? null : null} digits={3} suffix={x.input.label} disabled={!x.tracked} placeholder={x.tracked ? undefined : 'takipte değil'}
                    onChange={(v) => setCounts({ ...counts, [x.key]: v })} /></td>
                  <td className={clsx('text-right tabular-nums', diff !== null && diff < 0 && 'text-rose-600', diff !== null && diff > 0 && 'text-emerald-600')}>{diff === null ? '' : (diff > 0 ? '+' : '') + fmtStock(diff, x.unit)}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={4} className="py-6 text-center text-slate-500">Kayıt yok</td></tr>}
          </tbody>
        </table>
      </div>
      {dialog}
    </Modal>
  );
}

// ------------------------------------------------------------- hareketler
/** Hareketin açıklaması: ürün firesi, tedarikçi ve fatura bilgisi, not */
function moveDetail(m: StockMovement, engine: ReturnType<typeof useEngine>, supplierName: (id: string) => string | undefined) {
  const parts: string[] = [];
  if (m.productId) parts.push(`${engine.product(m.productId)?.name ?? 'silinmiş ürün'} × ${(m.productQty ?? 0).toLocaleString('tr-TR')}`);
  if (m.supplierId) parts.push(supplierName(m.supplierId) ?? 'silinmiş tedarikçi');
  if (m.invoiceNo && !m.invoiceId) parts.push(`Fatura ${m.invoiceNo}${m.invoiceDate && m.invoiceDate !== m.date ? ` (${fmtDate(m.invoiceDate)})` : ''}`);
  const generic = m.productId && m.note.startsWith('Ürün firesi:');
  if (m.note && !generic && !parts.some((p) => m.note.includes(p))) parts.push(m.note);
  if (m.unitPrice) parts.push(`${money(m.unitPrice)}/paket`);
  return parts.join(' · ');
}

function MovementList({ moves, onDelete }: { moves: StockMovement[]; onDelete: (m: StockMovement) => void }) {
  const engine = useEngine();
  const suppliers = useStore((s) => s.suppliers);
  const supplierName = useCallback((id: string) => suppliers.find((x) => x.id === id)?.name, [suppliers]);
  return (
    <table className={tableCls}>
      <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
        <th className="px-3 py-2">Tarih</th><th className="px-3 py-2">Tür</th><th className="px-3 py-2">Hammadde</th><th className="px-3 py-2 text-right">Miktar</th><th className="px-3 py-2">Açıklama</th><th className="w-10"></th>
      </tr></thead>
      <tbody>
        {moves.map((m) => {
          const ing = engine.ingredient(m.ingredientId);
          return (
            <tr key={m.id}>
              <td className="tabular-nums text-slate-500">{fmtDate(m.date)}</td>
              <td><Badge tone={MOVE_TONE[m.type]}>{MOVE_LABEL[m.type]}</Badge></td>
              <td className="font-medium">{ing?.name ?? '—'}</td>
              <td className={clsx('text-right font-medium tabular-nums', m.qty < 0 ? 'text-rose-600' : 'text-emerald-600')}>{m.qty > 0 ? '+' : ''}{fmtStock(m.qty, ing?.unit ?? '')}</td>
              <td className="max-w-[340px] truncate text-xs text-slate-500" title={moveDetail(m, engine, supplierName)}>
                {m.invoiceId && <a href={`/api/invoices/${encodeURIComponent(m.invoiceId)}/file`} target="_blank" rel="noreferrer noopener" title="Faturayı aç" className="mr-1 inline-flex align-middle text-brand-700"><Paperclip className="h-3.5 w-3.5" /></a>}
                {moveDetail(m, engine, supplierName)}
              </td>
              <td>{m.type !== 'sale' && !(m.type === 'transfer' && m.qty > 0) && <IconButton title={m.type === 'transfer' ? 'Transferi geri al' : 'Hareketi sil'} className="hover:text-rose-600" onClick={() => onDelete(m)}><Trash2 className="h-3.5 w-3.5" /></IconButton>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function useDeleteMove(reload: () => void, onChanged: () => void) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const del = async (m: StockMovement) => {
    if (m.type === 'transfer') {
      if (!m.batchId || m.qty > 0) { toast('Transferi gönderen şube geri alabilir', 'err'); return; }
      if (!(await confirm('Bu transfer geri alınsın mı? Partinin tüm kalemleri iki şubeden de silinir.'))) return;
      try { const r = await api.deleteTransfer(m.batchId); toast(`Transfer geri alındı (${r.deleted} hareket)`); reload(); onChanged(); } catch (e) { toast((e as Error).message, 'err'); }
      return;
    }
    const product = m.batchId && m.productId ? useStore.getState().products.find((p) => p.id === m.productId)?.name ?? 'ürün' : null;
    const msg = product
      ? `Bu kayıt "${product} × ${(m.productQty ?? 0).toLocaleString('tr-TR')}" ürün firesine ait. Firenin tüm hammadde hareketleri birlikte silinsin mi? Stok buna göre düzeltilir.`
      : `Bu ${MOVE_LABEL[m.type].toLocaleLowerCase('tr')} hareketi silinsin mi? Stok buna göre düzeltilir.`;
    if (!(await confirm(msg))) return;
    try {
      const r = await api.deleteMovement(m.id);
      toast(r.deleted && r.deleted > 1 ? `${r.deleted} hareket silindi` : 'Hareket silindi'); reload(); onChanged();
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  return { del, dialog };
}

function MovementsTab({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [range, setRange] = useState({ from: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), to: today() });
  const [type, setType] = useState('');
  const [moves, setMoves] = useState<StockMovement[] | null>(null);
  const reload = useCallback(() => { api.movements({ ...range, type, limit: 2000 }).then(setMoves).catch((e) => { toast(e.message, 'err'); setMoves([]); }); }, [range, type, toast]);
  useEffect(reload, [reload]);
  const { del, dialog } = useDeleteMove(reload, onChanged);
  return (
    <Card padded={false} title="Stok hareketleri" actions={<>
      <Input keepEnabled type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="h-8 w-36" />
      <span className="text-slate-400">–</span>
      <Input keepEnabled type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="h-8 w-36" />
      <Select keepEnabled value={type} onChange={(e) => setType(e.target.value)} className="h-8 w-36 text-xs"><option value="">Tüm türler</option>{(Object.keys(MOVE_LABEL) as MoveType[]).map((t) => <option key={t} value={t}>{MOVE_LABEL[t]}</option>)}</Select>
    </>}>
      {moves === null ? <p className="p-6 text-center text-sm text-slate-500">Yükleniyor…</p> : moves.length ? (
        <div className="max-h-[calc(100vh-330px)] overflow-auto"><MovementList moves={moves} onDelete={del} /></div>
      ) : <EmptyState title="Bu aralıkta hareket yok" />}
      <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">Satış hareketleri <Link to="/satis-girisi" className="text-brand-700 underline">Satış Girişi</Link> sayfasından giriş silinerek geri alınır.</p>
      {dialog}
    </Card>
  );
}

function HistoryModal({ ingredientId, onClose, onChanged }: { ingredientId: string; onClose: () => void; onChanged: () => void }) {
  const ing = useStore((s) => s.ingredients.find((i) => i.id === ingredientId));
  const toast = useToast();
  const [moves, setMoves] = useState<StockMovement[] | null>(null);
  const reload = useCallback(() => { api.movements({ ingredientId, limit: 1000 }).then(setMoves).catch((e) => { toast(e.message, 'err'); setMoves([]); }); }, [ingredientId, toast]);
  useEffect(reload, [reload]);
  const { del, dialog } = useDeleteMove(reload, onChanged);
  // en yeniden eskiye yürüyen bakiye
  const total = (moves ?? []).reduce((a, m) => a + m.qty, 0);
  return (
    <Modal open onClose={onClose} title={`${ing?.name ?? ''} · stok hareketleri`} size="lg">
      <p className="mb-3 text-sm text-slate-500">Son {moves?.length ?? 0} hareketin toplamı: <b className="tabular-nums text-slate-900 dark:text-white">{fmtStock(total, ing?.unit ?? '')}</b></p>
      {moves === null ? <p className="text-sm text-slate-500">Yükleniyor…</p> : moves.length ? <div className="max-h-[55vh] overflow-auto"><MovementList moves={moves} onDelete={del} /></div> : <EmptyState title="Hareket yok" />}
      {dialog}
    </Modal>
  );
}
