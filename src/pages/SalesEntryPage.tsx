import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCurrentBranch } from '../lib/branch';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Download, FileSpreadsheet, FileUp, Minus, PackageMinus, Plus, Save, Send, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { api } from '../lib/api';
import { useSync } from '../lib/sync';
import { useCan } from '../lib/auth';
import { fmtStock, stockConsumptionOfItems, toSubList } from '../lib/stock';
import { fmtDate, money, pct, today, trIncludes, uid } from '../lib/format';
import {
  Badge, Button, Card, EmptyState, Field, IconButton, Input, NumInput, PageHeader, ReadOnly, SearchInput, Select, Stat, tableCls, useConfirm, useToast,
} from '../components/ui';
import type { SalesOrder, StockRow } from '../types';
import { downloadSalesTemplate, readSalesSheet } from '../lib/salesImport';

/** toppings: bu satırdaki ürünlere eklenen ilave toppingler (toplam porsiyon) */
interface Row { key: string; productId: string; qty: number; toppings?: { toppingId: string; qty: number }[] }

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export default function SalesEntryPage() {
  const data = useStore();
  const engine = useEngine();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const [stock, setStock] = useState<Map<string, number>>(new Map());
  /** Stokta takip edilen ara reçetelerin hazırlık stoğu (çıkış biriminde) */
  const [subStock, setSubStock] = useState<Map<string, number>>(new Map());
  const [orders, setOrders] = useState<SalesOrder[] | null>(null);
  const [params] = useSearchParams();
  // Genel Bakış'tan ?gun=7|30|90 ile gelinirse geçmiş satışlar o dönemle açılır ve listeye kaydırılır
  const linkDays = Number(params.get('gun')) || 0;
  const [range, setRange] = useState({ from: daysAgo(linkDays > 0 ? linkDays : 30), to: today() });
  useEffect(() => {
    if (!linkDays) return;
    const t = setTimeout(() => document.getElementById('gecmis-satislar')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    return () => clearTimeout(t);
  }, [linkDays]);
  const [open, setOpen] = useState<string | null>(null);
  const [unmatched, setUnmatched] = useState<{ name: string; qty: number }[]>([]);
  const [multiDate, setMultiDate] = useState<string[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const unsaved = useSync((x) => x.pending);
  const canOrders = useCan('orders');
  const canDelete = useCan('ordersDelete');
  const canSettings = useCan('settings');

  // Ana menüdeki fiyat ve kategori bilgisi
  const branchMenu = useCurrentBranch()?.menuId ?? null;
  const listing = useMemo(() => {
    const m = new Map<string, { price: number | null; category: string }>();
    // şubenin menüsü önce: aynı ürün birden çok menüdeyse şubenin fiyatı geçerli
    const menus = [...data.menus].sort((a, b) => Number(b.id === branchMenu) - Number(a.id === branchMenu));
    for (const menu of menus) for (const c of menu.categories) for (const it of c.items) if (!m.has(it.productId)) m.set(it.productId, { price: it.price, category: c.name });
    return m;
  }, [data.menus, branchMenu]);

  const loadStock = useCallback(async () => {
    try {
      const [ing, sub] = await Promise.all([api.stock(), api.prepStock()]);
      setStock(new Map(ing.map((r: StockRow) => [r.ingredientId, r.qty])));
      setSubStock(new Map(sub.map((r) => [r.subRecipeId, r.qty])));
    } catch (e) { toast((e as Error).message, 'err'); }
  }, [toast]);
  const loadOrders = useCallback(async () => {
    try { setOrders(await api.orders(range)); } catch (e) { toast((e as Error).message, 'err'); setOrders([]); }
  }, [range, toast]);
  useEffect(() => { void loadStock(); }, [loadStock]);
  useEffect(() => { void loadOrders(); }, [loadOrders]);

  const products = useMemo(() => data.products.filter((p) => !p.archived && p.lines.length)
    .sort((a, b) => (listing.has(a.id) === listing.has(b.id) ? a.name.localeCompare(b.name, 'tr') : listing.has(a.id) ? -1 : 1)), [data.products, listing]);
  const matches = q.trim() ? products.filter((p) => trIncludes(p.name, q)).slice(0, 12) : [];

  const addQty = (items: { productId: string; qty: number }[]) => setRows((r) => {
    const out = [...r];
    for (const it of items) {
      const i = out.findIndex((x) => x.productId === it.productId);
      if (i >= 0) out[i] = { ...out[i], qty: Math.round((out[i].qty + it.qty) * 100) / 100 };
      else out.push({ key: uid('r'), productId: it.productId, qty: it.qty });
    }
    return out;
  });

  // Excel'den toplu yükleme: eşleşenler listeye eklenir, eşleşmeyenler aşağıda elle eşlenir
  const onExcel = async (file?: File) => {
    if (!file) return;
    try {
      const r = await readSalesSheet(file, products);
      setMultiDate(null);
      if (r.dates.length > 1) { setMultiDate(r.dates); return; }
      if (!r.read) { toast('Dosyada adedi girilmiş ürün satırı bulunamadı. "Ürün" ve "Adet" sütunları olmalı.', 'err'); return; }
      if (r.dates.length === 1 && r.dates[0] <= today()) setDate(r.dates[0]);
      addQty(r.matched);
      setUnmatched(r.unmatched);
      toast(`${r.matched.length} ürün eklendi${r.unmatched.length ? `; ${r.unmatched.length} ürün adı eşleşmedi, aşağıdan seçin` : ''}`, r.matched.length ? 'ok' : 'err');
    } catch (e) {
      toast(`Dosya okunamadı: ${(e as Error).message}`, 'err');
    }
  };
  const templateItems = () => {
    const seen = new Set<string>();
    const out: { category: string; name: string }[] = [];
    const menus = [...data.menus].sort((a, b) => Number(b.id === branchMenu) - Number(a.id === branchMenu));
    for (const m of menus) for (const c of m.categories) for (const it of c.items) {
      const p = engine.product(it.productId);
      if (p && !p.archived && !seen.has(p.id)) { seen.add(p.id); out.push({ category: c.name, name: p.name }); }
    }
    if (!out.length) products.forEach((p) => out.push({ category: '', name: p.name }));
    return out;
  };

  const add = (productId: string) => {
    setRows((r) => {
      const ex = r.find((x) => x.productId === productId);
      return ex ? r.map((x) => (x === ex ? { ...x, qty: x.qty + 1 } : x)) : [...r, { key: uid('r'), productId, qty: 1 }];
    });
    setQ('');
  };

  const valid = rows.filter((r) => r.qty > 0 && engine.product(r.productId));
  const toppingById = useMemo(() => new Map(data.toppings.map((t) => [t.id, t])), [data.toppings]);
  const rowToppings = (r: Row) => (r.toppings ?? []).filter((t) => t.qty > 0 && toppingById.has(t.toppingId)).map((t) => ({ ...t, topping: toppingById.get(t.toppingId)! }));
  // satır tutarı ve maliyeti: ürün × adet + ilave toppingler
  const rowPrice = (r: Row) => (listing.get(r.productId)?.price ?? 0) * r.qty + rowToppings(r).reduce((a, t) => a + (t.topping.price ?? 0) * t.qty, 0);
  const rowCost = (r: Row) => engine.productCost(r.productId) * r.qty + rowToppings(r).reduce((a, t) => a + engine.lineCost(t.topping.line) * t.qty, 0);
  const toppingUse = valid.flatMap((r) => rowToppings(r).map((t) => ({ line: t.topping.line, qty: t.qty })));
  const split = useMemo(() => stockConsumptionOfItems(engine, valid, toppingUse), [engine, valid, toppingUse]);
  const setRowToppings = (key: string, f: (l: { toppingId: string; qty: number }[]) => { toppingId: string; qty: number }[]) =>
    setRows((rs) => rs.map((x) => (x.key === key ? { ...x, toppings: f(x.toppings ?? []).filter((t) => t.qty > 0) } : x)));
  const consumption = split.ingredients;
  const consRows = [...consumption.entries()]
    .map(([id, qty]) => ({ ing: engine.ingredient(id)!, qty, cost: qty * engine.ingredientUnitCost(id), before: stock.get(id) ?? 0 }))
    .filter((x) => x.ing)
    .sort((a, b) => b.cost - a.cost);
  const revenue = valid.reduce((a, r) => a + rowPrice(r), 0);
  const cost = valid.reduce((a, r) => a + rowCost(r), 0);
  // takip edilen ara reçeteler: hazırlık stoğundan çıkış biriminde düşülür (ör. 1 pizza → 1 adet hamur = partinin 1/58'i)
  const subRows = [...split.subs.entries()]
    .map(([id, qty]) => ({ sub: engine.sub(id)!, qty, before: subStock.get(id) ?? 0 }))
    .filter((x) => x.sub)
    .sort((a, b) => a.sub.name.localeCompare(b.sub.name, 'tr'));
  // takip edilmeyen ara reçeteler: kendi stokları yok, içindeki hammaddeler düşülür
  const untrackedSubs = useMemo(() => {
    const out = new Map<string, string>();
    const walk = (lines: { type: string; refId?: string }[], depth: number) => {
      if (depth > 10) return;
      for (const l of lines) {
        if (!l.refId) continue;
        if (l.type === 'sub') { const x = engine.sub(l.refId); if (x && !x.stockTracked) { out.set(x.id, x.name); walk(x.lines, depth + 1); } }
        else if (l.type === 'product') { const p = engine.product(l.refId); if (p) walk(p.lines, depth + 1); }
      }
    };
    valid.forEach((r) => { walk(engine.product(r.productId)?.lines ?? [], 0); walk(rowToppings(r).map((t) => t.topping.line), 0); });
    return [...out.values()].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [engine, valid]);
  const negatives = consRows.filter((x) => x.before - x.qty < 0).length + subRows.filter((x) => x.before - x.qty < 0).length;

  const save = async () => {
    if (!valid.length || unsaved) return;
    const totalQty = valid.reduce((a, r) => a + r.qty, 0);
    const ok = await confirm(<div className="space-y-2">
      <p><b>{fmtDate(date)}</b> tarihli satış kaydedilsin mi?</p>
      <ul className="list-disc pl-5">
        <li>{valid.length} ürün, toplam {totalQty.toLocaleString('tr-TR')} adet · ciro {money(revenue, '₺', 0)}</li>
        {toppingUse.length > 0 && <li>{toppingUse.reduce((a, t) => a + t.qty, 0).toLocaleString('tr-TR')} porsiyon ilave topping (tutarı ve maliyeti ürünün satırına eklenir)</li>}
        <li>{consRows.length} hammadde stoktan düşülecek{negatives ? `; ${negatives} kalem eksiye düşecek` : ''}</li>
        {subRows.map((x) => <li key={x.sub.id}>{x.sub.name}: hazırlık stoğundan {fmtStock(x.qty, x.sub.yieldUnit)} düşülecek</li>)}
      </ul>
      <p className="text-xs text-slate-500">Kayıt hemen veritabanına yazılır. Gerekirse geçmiş girişlerden silerek stoku geri alabilirsiniz.</p>
    </div>, { title: 'Satışı kaydet', okLabel: 'Kaydet ve stoktan düş', tone: 'primary' });
    if (!ok) return;
    setSaving(true);
    try {
      await api.createOrder({
        date, note,
        // ilave toppinglerin tutarı ve maliyeti ürün satırına eklenir; adları ürün adının yanında saklanır
        items: valid.map((r) => {
          const tops = rowToppings(r);
          const base = listing.get(r.productId)?.price ?? null;
          return {
            productId: r.productId,
            productName: engine.product(r.productId)!.name + (tops.length ? ` (+ ${tops.map((t) => `${t.qty.toLocaleString('tr-TR')}× ${t.topping.name}`).join(', ')})` : ''),
            qty: r.qty,
            unitCost: Math.round((rowCost(r) / r.qty) * 1e6) / 1e6,
            unitPrice: base === null && !tops.some((t) => t.topping.price !== null) ? null : Math.round((rowPrice(r) / r.qty) * 1e4) / 1e4,
          };
        }),
        consumption: consRows.map((c) => ({ ingredientId: c.ing.id, qty: Math.round(c.qty * 1e6) / 1e6 })),
        subConsumption: toSubList(split.subs),
      });
      toast(`Satış kaydedildi; ${consRows.length} hammadde stoktan düşüldü`);
      setRows([]); setNote(''); setUnmatched([]);
      await Promise.all([loadStock(), loadOrders()]);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const periodTotals = useMemo(() => {
    const t = { revenue: 0, cost: 0, n: 0 };
    (orders ?? []).forEach((o) => o.items.forEach((i) => { t.revenue += (i.unitPrice ?? 0) * i.qty; t.cost += (i.unitCost ?? 0) * i.qty; t.n += i.qty; }));
    return t;
  }, [orders]);

  const sendToEngineering = async () => {
    const menu = data.menus[0];
    if (!menu || !orders?.length) return;
    const days = Math.max(1, (new Date(range.to).getTime() - new Date(range.from).getTime()) / 86400000 + 1);
    const totals = new Map<string, number>();
    orders.forEach((o) => o.items.forEach((i) => totals.set(i.productId, (totals.get(i.productId) ?? 0) + i.qty)));
    if (!(await confirm(`${fmtDate(range.from)} – ${fmtDate(range.to)} arası satışlar 30 günlüğe oranlanıp Menü Mühendisliği'ndeki aylık adetlerin yerine yazılsın mı?`))) return;
    const st = useStore.getState();
    menu.categories.forEach((c) => c.items.forEach((it) => st.setSales(menu.id, it.productId, Math.round(((totals.get(it.productId) ?? 0) / days) * 30))));
    toast('Aylık satış adetleri güncellendi');
  };

  return (
    <div>
      <PageHeader title="Satış Girişi" subtitle="Satılan ürünleri girin; reçetelerdeki hammadde miktarları (ara reçeteler ve fire dahil) stoktan otomatik düşülür."
        actions={<Link to="/pos-aktarim"><Button keepEnabled icon={<FileUp className="h-4 w-4" />}>POS raporu aktar</Button></Link>} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <ReadOnly when={!canOrders}>
        <Card title="Yeni satış" actions={<>
          <span className="text-xs text-slate-500">{valid.length} ürün · {valid.reduce((a, r) => a + r.qty, 0)} adet</span>
          <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} title="Menüdeki ürünlerle dolu, adet sütunu boş Excel şablonu" onClick={() => downloadSalesTemplate(templateItems())}>Şablon</Button>
          <Button size="sm" icon={<FileSpreadsheet className="h-3.5 w-3.5" />} onClick={() => fileRef.current?.click()}>Excel'den yükle</Button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label="Satış Excel dosyası" onChange={(e) => { void onExcel(e.target.files?.[0]); e.target.value = ''; }} />
        </>}>
          {multiDate && (
            <div className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              Dosyada {multiDate.length} farklı tarih var ({fmtDate(multiDate[0])} – {fmtDate(multiDate[multiDate.length - 1])}). Burada tek tarihli kayıt yapılır; her gün ayrı kaydedilsin diye bu dosyayı <Link to="/pos-aktarim" className="font-medium underline">POS raporu aktar</Link> sayfasından yükleyin.
              <button className="ml-2 text-xs underline" onClick={() => setMultiDate(null)}>Kapat</button>
            </div>
          )}
          {unmatched.length > 0 && (
            <div className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="font-medium">Eşleşmeyen {unmatched.length} ürün adı: ürünü seçin veya atlayın</p>
                <button className="text-xs underline" onClick={() => setUnmatched([])}>Hepsini atla</button>
              </div>
              <div className="space-y-1.5">
                {unmatched.map((u) => (
                  <div key={u.name} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1 truncate" title={u.name}>{u.name} <span className="tabular-nums text-amber-700 dark:text-amber-400">× {u.qty.toLocaleString('tr-TR')}</span></span>
                    <Select className="h-8 w-full text-xs sm:w-64" aria-label={`${u.name} için ürün`} value="" onChange={(e) => {
                      if (!e.target.value) return;
                      addQty([{ productId: e.target.value, qty: u.qty }]);
                      setUnmatched((l) => l.filter((x) => x !== u));
                    }}>
                      <option value="">Ürün seç…</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                    <button className="text-xs underline" onClick={() => setUnmatched((l) => l.filter((x) => x !== u))}>Atla</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="mb-3 grid gap-3 sm:grid-cols-[160px_1fr]">
            <Field label="Tarih"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Not"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ör. Akşam servisi, POS Z raporu no" /></Field>
          </div>
          <div className="relative mb-3">
            <SearchInput value={q} onChange={setQ} onEnter={() => matches[0] && add(matches[0].id)} placeholder="Ürün ara ve ekle (Enter ile ilk sonucu ekler)…" />
            {matches.length > 0 && (
              <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700">
                {matches.map((p) => (
                  <button key={p.id} onClick={() => add(p.id)} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
                    <span className="font-medium">{p.name}</span>
                    <span className="text-xs text-slate-500">{listing.get(p.id)?.category ?? 'Menüde yok'} · {money(listing.get(p.id)?.price, '₺', 0)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
          <table className={tableCls}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Ürün</th><th className="w-40 px-3 py-2 text-right">Adet</th><th className="px-3 py-2 text-right">Fiyat</th><th className="px-3 py-2 text-right">Maliyet</th><th className="w-10"></th>
            </tr></thead>
            <tbody>
              {rows.map((r) => {
                const p = engine.product(r.productId);
                return (
                  <tr key={r.key}>
                    <td>
                      <p className="font-medium">{p?.name ?? '—'}</p><p className="text-xs text-slate-500">{listing.get(r.productId)?.category ?? 'Menüde yok'}</p>
                      {(r.toppings ?? []).map((t) => {
                        const tp = toppingById.get(t.toppingId);
                        if (!tp) return null;
                        return (
                          <div key={t.toppingId} className="mt-1 flex items-center gap-1 text-xs">
                            <span className="min-w-0 truncate text-brand-700 dark:text-brand-400">+ {tp.name}</span>
                            <span className="text-slate-400">{money(tp.price, '₺', 0)}</span>
                            <IconButton title="Azalt" onClick={() => setRowToppings(r.key, (l) => l.map((x) => (x.toppingId === t.toppingId ? { ...x, qty: x.qty - 1 } : x)))}><Minus className="h-3 w-3" /></IconButton>
                            <NumInput compact value={t.qty} digits={2} className="w-12" onChange={(v) => setRowToppings(r.key, (l) => l.map((x) => (x.toppingId === t.toppingId ? { ...x, qty: Math.max(0, v ?? 0) } : x)))} />
                            <IconButton title="Artır" onClick={() => setRowToppings(r.key, (l) => l.map((x) => (x.toppingId === t.toppingId ? { ...x, qty: x.qty + 1 } : x)))}><Plus className="h-3 w-3" /></IconButton>
                          </div>
                        );
                      })}
                      {data.toppings.length > 0 && (
                        <Select aria-label={`${p?.name ?? ''} için topping ekle`} value="" className="mt-1 h-7 w-44 text-xs" onChange={(e) => {
                          const id = e.target.value;
                          if (!id) return;
                          // varsayılan: satırdaki her ürüne bir porsiyon
                          setRowToppings(r.key, (l) => (l.some((x) => x.toppingId === id) ? l.map((x) => (x.toppingId === id ? { ...x, qty: x.qty + r.qty } : x)) : [...l, { toppingId: id, qty: r.qty }]));
                        }}>
                          <option value="">+ Topping ekle…</option>
                          {data.toppings.map((t) => <option key={t.id} value={t.id}>{t.name}{t.price !== null ? ` · ${money(t.price, '₺', 0)}` : ''}</option>)}
                        </Select>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <IconButton title="Azalt" onClick={() => setRows(rows.map((x) => (x.key === r.key ? { ...x, qty: Math.max(0, x.qty - 1) } : x)))}><Minus className="h-3.5 w-3.5" /></IconButton>
                        <NumInput compact value={r.qty} digits={2} className="w-16" onChange={(v) => setRows(rows.map((x) => (x.key === r.key ? { ...x, qty: Math.max(0, v ?? 0) } : x)))} />
                        <IconButton title="Artır" onClick={() => setRows(rows.map((x) => (x.key === r.key ? { ...x, qty: x.qty + 1 } : x)))}><Plus className="h-3.5 w-3.5" /></IconButton>
                      </div>
                    </td>
                    <td className="text-right tabular-nums">{money(rowPrice(r), '₺', 0)}</td>
                    <td className="text-right tabular-nums text-slate-500">{money(rowCost(r))}</td>
                    <td><IconButton title="Kaldır" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan={5} className="py-8 text-center text-slate-500">Yukarıdan ürün arayarak ekleyin veya <b>Excel'den yükle</b> ile toplu getirin (Ürün ve Adet sütunları yeterli; <b>Şablon</b> menüdeki ürünlerle hazır gelir).</td></tr>}
            </tbody>
          </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex gap-5 text-sm">
              <span className="text-slate-500">Ciro <b className="tabular-nums text-slate-900 dark:text-white">{money(revenue, '₺', 0)}</b></span>
              <span className="text-slate-500">Maliyet <b className="tabular-nums text-slate-900 dark:text-white">{money(cost)}</b></span>
              <span className="text-slate-500">Food cost <b className="tabular-nums text-slate-900 dark:text-white">{revenue ? pct((cost / revenue) * 100) : '—'}</b></span>
            </div>
            <Button variant="primary" icon={<Save className="h-4 w-4" />} disabled={!valid.length || saving || unsaved > 0} onClick={save}>{saving ? 'Kaydediliyor…' : 'Kaydet ve stoktan düş'}</Button>
          </div>
          {unsaved > 0 && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Kaydedilmemiş {unsaved} değişiklik var (reçete, fiyat vb.). Stok düşümü kayıtlı reçetelere göre yapılmalı; önce alttaki <b>Kaydet</b> ile kaydedin veya vazgeçin.</p>}
        </Card>

        </ReadOnly>

        <Card title={<span className="flex items-center gap-2"><PackageMinus className="h-4 w-4" /> Stoktan düşülecekler</span>}
          actions={negatives > 0 ? <Badge tone="amber">{negatives} kalem eksiye düşecek</Badge> : undefined} padded={false}>
          {subRows.length > 0 && (
            <div className="border-b border-slate-100 dark:border-slate-800">
              <table className={tableCls}>
                <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Ara reçete (hazırlık stoğu)</th><th className="px-3 py-2 text-right">Düşülecek</th><th className="px-3 py-2 text-right">Mevcut</th><th className="px-3 py-2 text-right">Sonra</th>
                </tr></thead>
                <tbody>
                  {subRows.map((x) => {
                    const after = x.before - x.qty;
                    const batch = x.sub.yieldQty > 0 ? x.qty / x.sub.yieldQty : null;
                    return (
                      <tr key={x.sub.id}>
                        <td className="font-medium">{x.sub.name}
                          {x.sub.deductAt === 'sale' && <p className="text-xs font-normal text-slate-500">Hammaddeleri de aşağıda düşülür</p>}
                          {batch !== null && <p className="text-xs font-normal text-slate-500">1 parti = {fmtStock(x.sub.yieldQty, x.sub.yieldUnit)} · parti payı: {batch >= 1 ? `${(Math.round(batch * 100) / 100).toLocaleString('tr-TR')} parti` : `%${(batch * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`}</p>}
                        </td>
                        <td className="text-right tabular-nums">{fmtStock(x.qty, x.sub.yieldUnit)}</td>
                        <td className="text-right tabular-nums text-slate-500">{fmtStock(x.before, x.sub.yieldUnit)}</td>
                        <td className={clsx('text-right tabular-nums', after < 0 && 'font-semibold text-rose-600')}>{fmtStock(after, x.sub.yieldUnit)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {untrackedSubs.length > 0 && (
            <p className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-800/40">
              <b>{untrackedSubs.join(', ')}</b> stokta takip edilmiyor: kendi stoğu yok, içindeki hammaddeler aşağıda reçetedeki oranla düşülür.
              Hazırlık stoğundan düşülmesi için ara reçetede <b>Stokta takip et</b>'i açın.
            </p>
          )}
          {consRows.length ? (
            <div className="max-h-[560px] overflow-auto">
              <table className={tableCls}>
                <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Hammadde</th><th className="px-3 py-2 text-right">Düşülecek</th><th className="px-3 py-2 text-right">Mevcut</th><th className="px-3 py-2 text-right">Sonra</th><th className="px-3 py-2 text-right">Maliyet</th>
                </tr></thead>
                <tbody>
                  {consRows.map((c) => {
                    const after = c.before - c.qty;
                    return (
                      <tr key={c.ing.id}>
                        <td className="font-medium">{c.ing.name}</td>
                        <td className="text-right tabular-nums">{fmtStock(c.qty, c.ing.unit)}</td>
                        <td className="text-right tabular-nums text-slate-500">{fmtStock(c.before, c.ing.unit)}</td>
                        <td className={clsx('text-right tabular-nums', after < 0 && 'font-semibold text-rose-600')}>{fmtStock(after, c.ing.unit)}</td>
                        <td className="text-right tabular-nums text-slate-500">{money(c.cost)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : subRows.length ? null : <EmptyState title="Henüz ürün eklenmedi">Ürün ekledikçe reçetelere göre düşülecek hammaddeler burada hesaplanır.</EmptyState>}
          {negatives > 0 && <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">Eksiye düşen kalemler için önce <Link to="/stok" className="text-brand-700 underline">Stok</Link> sayfasından mal girişi veya sayım yapın. Kayıt yine de yapılabilir.</p>}
        </Card>
      </div>

      <Card id="gecmis-satislar" className="mt-4 scroll-mt-4" padded={false} title="Geçmiş satış girişleri" actions={<>
        <Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="h-8 w-36" />
        <span className="text-slate-400">–</span>
        <Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="h-8 w-36" />
        <Button size="sm" icon={<Send className="h-3.5 w-3.5" />} disabled={!orders?.length || !canSettings} title={!canSettings ? 'Ayar yetkisi gerekiyor' : undefined} onClick={sendToEngineering}>Menü Mühendisliği'ne aktar</Button>
      </>}>
        <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-4">
          <Stat label="Giriş sayısı" value={orders?.length ?? '…'} />
          <Stat label="Satılan ürün" value={`${periodTotals.n.toLocaleString('tr-TR')} adet`} />
          <Stat label="Ciro" value={money(periodTotals.revenue, '₺', 0)} />
          <Stat label="Maliyet / food cost" value={money(periodTotals.cost, '₺', 0)} hint={periodTotals.revenue ? `Food cost ${pct((periodTotals.cost / periodTotals.revenue) * 100)}` : undefined} />
        </div>
        {orders === null ? <p className="p-6 text-center text-sm text-slate-500">Yükleniyor…</p> : orders.length ? (
          <table className={tableCls}>
            <tbody>
              {orders.map((o) => {
                const rev = o.items.reduce((a, i) => a + (i.unitPrice ?? 0) * i.qty, 0);
                const cst = o.items.reduce((a, i) => a + (i.unitCost ?? 0) * i.qty, 0);
                const isOpen = open === o.id;
                return (
                  <Fragment key={o.id}>
                    <tr className="cursor-pointer" onClick={() => setOpen(isOpen ? null : o.id)}>
                      <td className="w-8">{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                      <td className="w-32 whitespace-nowrap tabular-nums">{fmtDate(o.date)}{o.source === 'pos' && <Badge tone="blue" className="ml-1.5">POS</Badge>}</td>
                      <td className="w-full max-w-0"><p className="truncate" title={o.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}>{o.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}</p>{o.note && <p className="text-xs text-slate-500">{o.note}</p>}</td>
                      <td className="text-right tabular-nums">{money(rev, '₺', 0)}</td>
                      <td className="text-right tabular-nums text-slate-500">{money(cst)}</td>
                      <td className="w-10" onClick={(e) => e.stopPropagation()}>
                        <IconButton title="Sil (stok geri alınır)" disabled={!canDelete} className="hover:text-rose-600" onClick={async () => {
                          if (await confirm('Bu satış girişi silinsin mi? Düşülen hammadde miktarları stoğa geri eklenir.')) {
                            try { await api.deleteOrder(o.id); toast('Satış girişi silindi, stok geri alındı'); await Promise.all([loadOrders(), loadStock()]); } catch (e) { toast((e as Error).message, 'err'); }
                          }
                        }}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td></td>
                        <td colSpan={5} className="bg-slate-50 dark:bg-slate-900/60">
                          <div className="grid gap-4 py-2 md:grid-cols-2">
                            <div>
                              <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Ürünler</p>
                              {o.items.map((i, k) => (
                                <p key={k} className="flex justify-between gap-2 text-sm">
                                  <span>{i.qty}× {i.productName}
                                    {!!i.compQty && <span className="ml-1 text-xs text-slate-500">({i.compQty} ikram)</span>}
                                    {!!i.discount && <span className="ml-1 text-xs text-slate-500">(indirim {money(i.discount, '₺', 0)})</span>}
                                  </span>
                                  <span className="tabular-nums text-slate-500">{money((i.unitPrice ?? 0) * i.qty, '₺', 0)}</span>
                                </p>
                              ))}
                              {o.sourceRef && <p className="mt-1 text-xs text-slate-400">Dosya: {o.sourceRef}</p>}
                            </div>
                            <div>
                              <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Stoktan düşülen ({o.consumption.length})</p>
                              <div className="max-h-48 overflow-auto">
                                {o.consumption.map((c) => { const ing = engine.ingredient(c.ingredientId); return <p key={c.ingredientId} className="flex justify-between text-sm"><span>{ing?.name ?? '—'}</span><span className="tabular-nums text-slate-500">{fmtStock(c.qty, ing?.unit ?? '')}</span></p>; })}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : <EmptyState title="Bu dönemde satış girişi yok" />}
      </Card>
      {dialog}
    </div>
  );
}
