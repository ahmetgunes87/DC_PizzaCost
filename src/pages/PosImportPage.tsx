import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCurrentBranch } from '../lib/branch';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, CheckCheck, FileSpreadsheet, RotateCcw, Save, Trash2, Upload, Wand2, X } from 'lucide-react';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { api } from '../lib/api';
import { useCan } from '../lib/auth';
import { useSync } from '../lib/sync';
import { stockConsumptionOfItems, toIngList, toSubList } from '../lib/stock';
import { fmtDate, money, pct, today, uid } from '../lib/format';
import {
  FIELD_LABELS, REQUIRED, aggregate, dateAbove, detectHeader, distinctNames, extractLines, findTemplate, guessColumns, posKey, readFile,
  resolve, suggestProduct, templateConfig, type ColMap, type Sheet,
} from '../lib/pos';
import { IngredientPicker, type PickItem } from '../components/IngredientPicker';
import {
  Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, PageHeader, ReadOnly, SearchInput, Select, Stat, Tabs, tableCls, useConfirm, useToast,
} from '../components/ui';
import type { PosField, PosMapping, PosTemplate, SalesOrder } from '../types';

type Existing = Awaited<ReturnType<typeof api.posExisting>>;
type MatchFilter = 'todo' | 'all' | 'ignored';
const FIELDS: PosField[] = ['name', 'qty', 'amount', 'unitPrice', 'discount', 'date'];

export default function PosImportPage() {
  const data = useStore();
  const engine = useEngine();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const canOrders = useCan('orders');
  const canDelete = useCan('ordersDelete');
  const unsaved = useSync((x) => x.pending);

  // ---- kayıtlı eşleştirmeler ve şablonlar
  const [saved, setSaved] = useState<Map<string, PosMapping>>(new Map());
  const [templates, setTemplates] = useState<PosTemplate[]>([]);
  const loadConfig = useCallback(async () => {
    try {
      const c = await api.posConfig();
      setSaved(new Map(c.mappings.map((m) => [m.posKey, m])));
      setTemplates(c.templates);
    } catch (e) { toast((e as Error).message, 'err'); }
  }, [toast]);
  useEffect(() => { void loadConfig(); }, [loadConfig]);

  // ---- dosya
  const [file, setFile] = useState<{ name: string; sheets: Sheet[] } | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [cols, setCols] = useState<ColMap>({});
  const [template, setTemplate] = useState<PosTemplate | null>(null);
  const [date, setDate] = useState(today());
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rows = file?.sheets[sheetIdx]?.rows ?? [];
  const headers = rows[headerRow] ?? [];

  const applySheet = useCallback((sheets: Sheet[], idx: number) => {
    const r = sheets[idx]?.rows ?? [];
    const h = detectHeader(r);
    setHeaderRow(h);
    const t = findTemplate(templates, r[h] ?? []);
    setTemplate(t?.template ?? null);
    setCols(t?.cols ?? guessColumns(r[h] ?? []));
    setDate(dateAbove(r, h) ?? today());
  }, [templates]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) { toast('Dosya çok büyük (en çok 15 MB)', 'err'); return; }
    try {
      const sheets = readFile(await f.arrayBuffer(), f.name);
      if (!sheets.length) { toast('Dosyada okunabilir satır yok', 'err'); return; }
      // en çok satırı olan sayfa genelde satış listesidir
      const idx = sheets.reduce((b, s, i) => (s.rows.length > sheets[b].rows.length ? i : b), 0);
      setFile({ name: f.name, sheets });
      setSheetIdx(idx);
      setEdits(new Map());
      setDone(null);
      applySheet(sheets, idx);
    } catch (e) {
      toast(`Dosya okunamadı: ${(e as Error).message}`, 'err');
    }
  };

  const colsOk = REQUIRED.every((f) => cols[f] !== undefined);
  const { lines, skipped } = useMemo(() => (colsOk ? extractLines(rows, headerRow, cols) : { lines: [], skipped: [] }), [rows, headerRow, cols, colsOk]);
  const names = useMemo(() => distinctNames(lines), [lines]);

  // ---- ürün eşleştirme (kayıtlı + bu oturumdaki düzenlemeler)
  const [edits, setEdits] = useState<Map<string, PosMapping>>(new Map());
  const branchMenu = useCurrentBranch()?.menuId ?? null;
  const listing = useMemo(() => {
    const m = new Map<string, { price: number | null; category: string }>();
    // şubenin menüsü önce: aynı ürün birden çok menüdeyse şubenin fiyatı geçerli
    const menus = [...data.menus].sort((a, b) => Number(b.id === branchMenu) - Number(a.id === branchMenu));
    for (const menu of menus) for (const c of menu.categories) for (const it of c.items) if (!m.has(it.productId)) m.set(it.productId, { price: it.price, category: c.name });
    return m;
  }, [data.menus, branchMenu]);
  const pickItems: PickItem[] = useMemo(() => data.products.filter((p) => !p.archived)
    .map((p) => ({ id: p.id, name: p.name, group: listing.get(p.id)?.category ?? (p.lines.length ? 'Menüde değil' : 'Reçetesi yok') }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr')), [data.products, listing]);
  const exists = useCallback((id: string) => !!engine.product(id), [engine]);
  const mappingOf = useCallback((key: string) => edits.get(key) ?? saved.get(key), [edits, saved]);
  const resolution = useCallback((key: string) => resolve(mappingOf(key), exists), [mappingOf, exists]);
  const suggestions = useMemo(() => {
    const inMenu = pickItems.filter((p) => listing.has(p.id));
    const m = new Map<string, string>();
    for (const n of names) {
      if (resolution(n.key)) continue;
      const s = suggestProduct(inMenu, n.name) ?? suggestProduct(pickItems, n.name);
      if (s) m.set(n.key, s.id);
    }
    return m;
  }, [names, pickItems, listing, resolution]);

  const setMapping = (key: string, name: string, patch: { productId?: string | null; ignored?: boolean }) => setEdits((e) => {
    const n = new Map(e);
    n.set(key, { posKey: key, posName: name, productId: patch.ignored ? null : patch.productId ?? null, ignored: !!patch.ignored });
    return n;
  });
  const acceptSuggestions = () => setEdits((e) => {
    const n = new Map(e);
    for (const x of names) { const s = suggestions.get(x.key); if (s && !resolution(x.key)) n.set(x.key, { posKey: x.key, posName: x.name, productId: s, ignored: false }); }
    return n;
  });

  const unresolved = names.filter((n) => !resolution(n.key));
  const ignored = names.filter((n) => { const r = resolution(n.key); return r && 'ignored' in r; });
  const [filter, setFilter] = useState<MatchFilter>('todo');
  const [q, setQ] = useState('');
  useEffect(() => { setFilter(unresolved.length ? 'todo' : 'all'); }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownNames = names
    .filter((n) => filter === 'all' || (filter === 'todo' ? !resolution(n.key) : ignored.includes(n)))
    .filter((n) => !q || posKey(n.name).includes(posKey(q)));

  // ---- önizleme
  const days = useMemo(() => aggregate(lines, (k) => { const r = resolution(k); return r && 'productId' in r ? r.productId : null; }, date), [lines, resolution, date]);
  const preview = useMemo(() => days.map((d) => {
    const items = d.items.map((i) => {
      const p = engine.product(i.productId)!;
      const listPrice = listing.get(i.productId)?.price ?? null;
      const soldQty = i.qty - i.compQty;
      const unitPrice = i.hasAmount ? (i.qty ? i.amount / i.qty : 0) : listPrice;
      return {
        ...i, name: p.name, listPrice, unitCost: engine.productCost(i.productId), unitPrice,
        revenue: i.hasAmount ? i.amount : (listPrice ?? 0) * soldQty,
        noRecipe: !p.lines.length,
      };
    }).sort((a, b) => b.qty - a.qty);
    const { ingredients: consumption, subs: subConsumption } = stockConsumptionOfItems(engine, items);
    const revenue = items.reduce((a, i) => a + i.revenue, 0);
    const cost = items.reduce((a, i) => a + i.unitCost * i.qty, 0);
    return {
      date: d.date, items, consumption, subConsumption, revenue, cost,
      qty: items.reduce((a, i) => a + i.qty, 0), discount: items.reduce((a, i) => a + i.discount, 0), comp: items.reduce((a, i) => a + i.compQty, 0),
    };
  }), [days, engine, listing]);
  const unmatchedQty = unresolved.reduce((a, n) => a + n.qty, 0);
  const totalQty = names.reduce((a, n) => a + n.qty, 0);

  // ---- aynı gün daha önce aktarıldı mı?
  const [existing, setExisting] = useState<Existing>([]);
  const [replace, setReplace] = useState(true);
  const dateKey = preview.map((d) => d.date).join(',');
  useEffect(() => {
    if (!dateKey) { setExisting([]); return; }
    let live = true;
    const t = setTimeout(() => { api.posExisting(dateKey.split(',')).then((r) => live && setExisting(r)).catch(() => live && setExisting([])); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [dateKey]);
  useEffect(() => { setReplace(canDelete); }, [canDelete, existing.length]);

  // ---- şablon
  const [tplOpen, setTplOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const saveTemplate = async () => {
    const t: PosTemplate = { id: template?.id ?? uid('tpl'), name: tplName.trim() || 'POS raporu', config: templateConfig(headers, cols) };
    try { await api.savePosTemplate(t); toast(`"${t.name}" şablonu kaydedildi; aynı başlıklı dosyalarda otomatik uygulanır`); setTemplate(t); setTplOpen(false); await loadConfig(); } catch (e) { toast((e as Error).message, 'err'); }
  };

  // ---- aktar
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ days: number; qty: number; revenue: number; movements: number; removed: number } | null>(null);
  const run = async () => {
    if (!preview.length || unsaved) return;
    const dup = existing.length > 0;
    const ok = await confirm(<div className="space-y-2">
      <p><b>{file?.name}</b> aktarılsın mı?</p>
      <ul className="list-disc pl-5">
        <li>{preview.length === 1 ? fmtDate(preview[0].date) : `${preview.length} gün (${fmtDate(preview[0].date)} – ${fmtDate(preview[preview.length - 1].date)})`}</li>
        <li>{preview.reduce((a, d) => a + d.items.length, 0)} ürün, {preview.reduce((a, d) => a + d.qty, 0).toLocaleString('tr-TR')} adet · ciro {money(preview.reduce((a, d) => a + d.revenue, 0), '₺', 0)}</li>
        <li>Reçetelerdeki hammaddeler stoktan düşülecek</li>
        {unresolved.length > 0 && <li className="text-amber-700 dark:text-amber-400">{unresolved.length} eşleşmeyen ad ({unmatchedQty.toLocaleString('tr-TR')} adet) aktarılmayacak</li>}
        {dup && (replace
          ? <li className="text-amber-700 dark:text-amber-400">Bu günlerin önceki {existing.length} POS aktarımı silinip yenisiyle değiştirilecek</li>
          : <li className="text-rose-700 dark:text-rose-400">Bu günler daha önce aktarılmış; satışlar <b>iki kez</b> sayılacak</li>)}
      </ul>
    </div>, { title: 'POS satışlarını aktar', okLabel: 'Aktar ve stoktan düş', tone: dup && !replace ? 'danger' : 'primary' });
    if (!ok) return;
    setBusy(true);
    try {
      const orders: Omit<SalesOrder, 'id' | 'createdAt'>[] = preview.map((d) => ({
        date: d.date, note: `POS: ${file?.name ?? ''}`.slice(0, 500), source: 'pos', sourceRef: file?.name ?? '',
        items: d.items.map((i) => ({
          productId: i.productId, productName: i.name, qty: i.qty,
          unitCost: Math.round(i.unitCost * 1e6) / 1e6,
          unitPrice: i.unitPrice === null ? null : Math.round(i.unitPrice * 1e4) / 1e4,
          listPrice: i.listPrice, discount: i.discount || null, compQty: i.compQty || null,
        })),
        consumption: toIngList(d.consumption), subConsumption: toSubList(d.subConsumption),
      }));
      // dosyada geçen tüm adların eşleştirmesi (öneriyle kabul edilenler dahil) hatırlanır
      const mappings = names.map((n) => edits.get(n.key)).filter((m): m is PosMapping => !!m);
      const r = await api.posImport({ orders, replaceIds: existing.length && replace ? existing.map((x) => x.id) : [], mappings });
      setDone({
        days: orders.length, qty: preview.reduce((a, d) => a + d.qty, 0), revenue: preview.reduce((a, d) => a + d.revenue, 0),
        movements: r.created.reduce((a, c) => a + c.movements, 0), removed: r.removed,
      });
      toast('POS satışları aktarıldı');
      setFile(null); setEdits(new Map()); setExisting([]);
      await loadConfig();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const [manageOpen, setManageOpen] = useState(false);

  return (
    <div>
      <PageHeader title="POS Aktarımı"
        subtitle="Kasanın günlük satış raporunu (Z raporu, ürün satış raporu) Excel veya CSV olarak yükleyin. Ürün adları bir kez eşleştirilir, sonraki aktarımlarda hatırlanır."
        actions={<>
          <Button icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => setManageOpen(true)}>Eşleştirmeler ({saved.size}) · Şablonlar ({templates.length})</Button>
          <Link to="/satis-girisi"><Button>Satış Girişi</Button></Link>
        </>} />

      <ReadOnly when={!canOrders}>
        {done && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:ring-emerald-900">
            <CheckCheck className="h-5 w-5" />
            <span><b>{done.days} gün</b> aktarıldı: {done.qty.toLocaleString('tr-TR')} adet, ciro {money(done.revenue, '₺', 0)}, {done.movements} stok hareketi.{done.removed ? ` ${done.removed} eski aktarım değiştirildi.` : ''}</span>
            <span className="ml-auto flex gap-2">
              <Link to="/satis-girisi"><Button size="sm" keepEnabled>Satış girişlerini gör</Button></Link>
              <Link to="/"><Button size="sm" keepEnabled>Genel Bakış</Button></Link>
            </span>
          </div>
        )}

        {!file ? (
          <Card>
            <label
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => { e.preventDefault(); setDragOver(false); void onFile(e.dataTransfer.files[0]); }}
              className={clsx('flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-14 text-center transition',
                dragOver ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/30' : 'border-slate-200 hover:border-brand-400 dark:border-slate-700',
                !canOrders && 'pointer-events-none opacity-50')}>
              <Upload className="h-8 w-8 text-brand-600" />
              <span className="text-base font-semibold">POS raporunu sürükleyip bırakın veya seçin</span>
              <span className="max-w-xl text-sm text-slate-500">Excel (.xlsx, .xls) veya CSV. Dosyada en az <b>ürün adı</b> ve <b>adet</b> sütunu olmalı; tutar, indirim ve tarih sütunları varsa onlar da kullanılır.
                Birden çok günlük rapor tek dosyada olabilir (tarih sütunu ile).</span>
              <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv,.txt,.tsv" className="hidden" disabled={!canOrders} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </Card>
        ) : (
          <div className="space-y-4">
            {/* ---------------------------------------------------------------- 1. sütunlar */}
            <Card title={<span className="flex items-center gap-2">1. Dosya ve sütunlar {colsOk ? <Badge tone="green">Hazır</Badge> : <Badge tone="amber">Ürün adı ve adet sütununu seçin</Badge>}</span>}
              actions={<>
                {template && <Badge tone="blue">Şablon: {template.name}</Badge>}
                <Button size="sm" icon={<Save className="h-3.5 w-3.5" />} disabled={!colsOk} onClick={() => { setTplName(template?.name ?? ''); setTplOpen(true); }}>{template ? 'Şablonu güncelle' : 'Şablon olarak kaydet'}</Button>
                <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => setFile(null)}>Dosyayı kaldır</Button>
              </>}>
              <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Dosya"><p className="truncate pt-1.5 text-sm font-medium" title={file.name}>{file.name}</p></Field>
                {file.sheets.length > 1 && (
                  <Field label="Sayfa">
                    <Select value={sheetIdx} onChange={(e) => { const i = Number(e.target.value); setSheetIdx(i); applySheet(file.sheets, i); }}>
                      {file.sheets.map((s, i) => <option key={i} value={i}>{s.name} ({s.rows.length} satır)</option>)}
                    </Select>
                  </Field>
                )}
                <Field label="Başlık satırı" hint="Sütun adlarının olduğu satır">
                  <Select value={headerRow} onChange={(e) => { const h = Number(e.target.value); setHeaderRow(h); setCols(findTemplate(templates, rows[h] ?? [])?.cols ?? guessColumns(rows[h] ?? [])); }}>
                    {rows.slice(0, 30).map((r, i) => <option key={i} value={i}>{i + 1}. satır: {r.filter((c) => c !== null).slice(0, 4).map(String).join(' · ').slice(0, 60)}</option>)}
                  </Select>
                </Field>
                <Field label={cols.date !== undefined ? 'Tarihsiz satırlar için gün' : 'Satış günü'} hint={cols.date !== undefined ? 'Tarih sütunundaki günler kullanılır' : 'Rapordan okunduysa otomatik gelir'}>
                  <Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value || today())} />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {FIELDS.map((f) => (
                  <Field key={f} label={`${FIELD_LABELS[f]}${REQUIRED.includes(f) ? ' *' : ''}`}>
                    <Select value={cols[f] ?? ''} onChange={(e) => setCols((c) => { const n = { ...c }; if (e.target.value === '') delete n[f]; else n[f] = Number(e.target.value); return n; })}
                      className={clsx(REQUIRED.includes(f) && cols[f] === undefined && 'ring-amber-400')}>
                      <option value="">— yok —</option>
                      {headers.map((h, i) => <option key={i} value={i}>{h === null || h === '' ? `Sütun ${i + 1}` : String(h)}</option>)}
                    </Select>
                  </Field>
                ))}
              </div>
              {colsOk && (
                <div className="mt-3 overflow-auto rounded-lg ring-1 ring-slate-100 dark:ring-slate-800">
                  <table className={clsx(tableCls, 'text-xs')}>
                    <thead><tr className="bg-slate-50 text-left text-slate-500 dark:bg-slate-900">
                      <th className="px-3 py-1.5">Satır</th>{FIELDS.filter((f) => cols[f] !== undefined).map((f) => <th key={f} className="px-3 py-1.5">{FIELD_LABELS[f]}</th>)}
                    </tr></thead>
                    <tbody>
                      {lines.slice(0, 5).map((l) => (
                        <tr key={l.row}>
                          <td className="text-slate-400">{l.row}</td>
                          {FIELDS.filter((f) => cols[f] !== undefined).map((f) => <td key={f} className={clsx(f !== 'name' && f !== 'date' && 'tabular-nums')}>
                            {f === 'name' ? l.name : f === 'qty' ? l.qty : f === 'date' ? (l.date ? fmtDate(l.date) : '—') : f === 'discount' ? (l.discount ?? '—') : f === 'amount' ? (l.amount ?? '—') : String(rows[l.row - 1][cols[f]!] ?? '—')}
                          </td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="border-t border-slate-100 px-3 py-1.5 text-xs text-slate-500 dark:border-slate-800">
                    {lines.length} satış satırı okundu{skipped.length ? `, ${skipped.length} satır atlandı (${[...new Set(skipped.map((s) => s.reason))].join(', ')})` : ''}.
                    {lines.length > 5 && ' İlk 5 satır gösteriliyor.'}
                  </p>
                </div>
              )}
            </Card>

            {/* ---------------------------------------------------------------- 2. eşleştirme */}
            {colsOk && (
              <Card padded={false} title={<span className="flex items-center gap-2">2. Ürün eşleştirme {unresolved.length ? <Badge tone="amber">{unresolved.length} eşleşmeyen</Badge> : <Badge tone="green">Tümü eşleşti</Badge>}</span>}
                actions={<>
                  {suggestions.size > 0 && <Button size="sm" variant="primary" icon={<Wand2 className="h-3.5 w-3.5" />} onClick={acceptSuggestions}>Önerileri kabul et ({suggestions.size})</Button>}
                </>}>
                <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
                  <Tabs value={filter} onChange={setFilter} items={[
                    { value: 'todo', label: `Eşleşmeyen (${unresolved.length})` }, { value: 'all', label: `Tümü (${names.length})` }, { value: 'ignored', label: `Yok sayılan (${ignored.length})` },
                  ]} />
                  <SearchInput value={q} onChange={setQ} className="w-56" placeholder="POS adında ara…" />
                  <span className="ml-auto text-xs text-slate-500">Reçetesi olmayan ürünler (ör. içecekler) için <b>Yok say</b> deyin; stoktan düşülmez ve bir daha sorulmaz.</span>
                </div>
                <div className="max-h-[520px] overflow-auto">
                  <table className={tableCls}>
                    <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2">POS'taki ad</th><th className="px-3 py-2 text-right">Adet</th><th className="px-3 py-2 text-right">Tutar</th>
                      <th className="w-[360px] px-3 py-2">Reçete</th><th className="px-3 py-2"></th>
                    </tr></thead>
                    <tbody>
                      {shownNames.map((n) => {
                        const r = resolution(n.key);
                        const isIgnored = !!r && 'ignored' in r;
                        const pid = r && 'productId' in r ? r.productId : '';
                        const sug = suggestions.get(n.key);
                        const edited = edits.has(n.key);
                        return (
                          <tr key={n.key} className={clsx(isIgnored && 'text-slate-400')}>
                            <td>
                              <span className="font-medium">{n.name}</span>
                              {!edited && r && <span className="ml-2 text-xs text-slate-400">hatırlandı</span>}
                            </td>
                            <td className="text-right tabular-nums">{n.qty.toLocaleString('tr-TR')}</td>
                            <td className="text-right tabular-nums text-slate-500">{n.amount ? money(n.amount, '₺', 0) : '—'}</td>
                            <td>
                              {isIgnored ? <span className="text-xs">Yok sayılıyor — stoktan düşülmez</span> : (
                                <div className="flex items-center gap-2">
                                  <IngredientPicker value={pid} onChange={(id) => setMapping(n.key, n.name, { productId: id || null })} ingredients={pickItems} noun="ürün" placeholder="Ürün ara…" className="flex-1" />
                                  {!pid && sug && (
                                    <button type="button" className="shrink-0 rounded-md bg-brand-50 px-2 py-1 text-xs text-brand-800 ring-1 ring-brand-200 hover:bg-brand-100 disabled:opacity-50 dark:bg-brand-950/50 dark:text-brand-200 dark:ring-brand-900"
                                      disabled={!canOrders} onClick={() => setMapping(n.key, n.name, { productId: sug })} title="Öneriyi kabul et">
                                      <Check className="mr-1 inline h-3 w-3" />{engine.product(sug)?.name}
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="whitespace-nowrap text-right">
                              {isIgnored
                                ? <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setMapping(n.key, n.name, { productId: null })}>Geri al</Button>
                                : <Button size="sm" variant="ghost" onClick={() => setMapping(n.key, n.name, { ignored: true })}>Yok say</Button>}
                            </td>
                          </tr>
                        );
                      })}
                      {!shownNames.length && <tr><td colSpan={5} className="py-8 text-center text-sm text-slate-500">{filter === 'todo' ? 'Eşleşmeyen ad kalmadı.' : 'Kayıt yok.'}</td></tr>}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}

            {/* ---------------------------------------------------------------- 3. önizleme */}
            {colsOk && (
              <Card title="3. Önizleme ve aktarım" actions={unresolved.length > 0 ? <Badge tone="amber">{pct(totalQty ? (unmatchedQty / totalQty) * 100 : 0)} adet eşleşmedi</Badge> : undefined}>
                {preview.length ? (
                  <>
                    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
                      <Stat label={preview.length === 1 ? 'Gün' : 'Günler'} value={preview.length === 1 ? fmtDate(preview[0].date) : `${preview.length} gün`} />
                      <Stat label="Aktarılacak" value={`${preview.reduce((a, d) => a + d.qty, 0).toLocaleString('tr-TR')} adet`} hint={`${new Set(preview.flatMap((d) => d.items.map((i) => i.productId))).size} ürün`} />
                      <Stat label="Ciro" value={money(preview.reduce((a, d) => a + d.revenue, 0), '₺', 0)} />
                      <Stat label="Maliyet" value={money(preview.reduce((a, d) => a + d.cost, 0), '₺', 0)}
                        hint={(() => { const r = preview.reduce((a, d) => a + d.revenue, 0); return r ? `Food cost ${pct((preview.reduce((a, d) => a + d.cost, 0) / r) * 100)}` : undefined; })()} />
                      <Stat label="İndirim / ikram" value={money(preview.reduce((a, d) => a + d.discount, 0), '₺', 0)} hint={`${preview.reduce((a, d) => a + d.comp, 0).toLocaleString('tr-TR')} adet ikram`} />
                    </div>

                    {existing.length > 0 && (
                      <div className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900">
                        <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" /> Bu gün{preview.length > 1 ? 'ler' : ''} daha önce POS'tan aktarılmış</p>
                        <ul className="my-2 list-disc pl-6 text-xs">
                          {existing.map((x) => <li key={x.id}>{fmtDate(x.date)} · {x.items} ürün, {Number(x.qty).toLocaleString('tr-TR')} adet {x.sourceRef && `· ${x.sourceRef}`}</li>)}
                        </ul>
                        <label className="mr-4 inline-flex items-center gap-2"><input type="radio" checked={replace} disabled={!canDelete} onChange={() => setReplace(true)} /> Eskisini sil, yenisiyle değiştir{!canDelete && ' (silme yetkiniz yok)'}</label>
                        <label className="inline-flex items-center gap-2"><input type="radio" checked={!replace} onChange={() => setReplace(false)} /> Yine de ekle (satışlar iki kez sayılır)</label>
                      </div>
                    )}

                    <div className="max-h-[420px] overflow-auto rounded-lg ring-1 ring-slate-100 dark:ring-slate-800">
                      <table className={tableCls}>
                        <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                          {preview.length > 1 && <th className="px-3 py-2">Gün</th>}
                          <th className="px-3 py-2">Ürün</th><th className="px-3 py-2 text-right">Adet</th><th className="px-3 py-2 text-right">İkram</th>
                          <th className="px-3 py-2 text-right">Birim fiyat</th><th className="px-3 py-2 text-right">Menü fiyatı</th><th className="px-3 py-2 text-right">İndirim</th>
                          <th className="px-3 py-2 text-right">Ciro</th><th className="px-3 py-2 text-right">Maliyet</th>
                        </tr></thead>
                        <tbody>
                          {preview.flatMap((d) => d.items.map((i) => (
                            <tr key={d.date + i.productId}>
                              {preview.length > 1 && <td className="tabular-nums text-slate-500">{fmtDate(d.date)}</td>}
                              <td>
                                <span className="font-medium">{i.name}</span>
                                {i.noRecipe && <Badge tone="amber" className="ml-2">Reçetesi yok</Badge>}
                                {i.posNames.length > 1 || posKey(i.posNames[0]) !== posKey(i.name) ? <span className="block text-xs text-slate-400">POS: {i.posNames.join(', ')}</span> : null}
                              </td>
                              <td className="text-right tabular-nums">{i.qty.toLocaleString('tr-TR')}</td>
                              <td className="text-right tabular-nums text-slate-500">{i.compQty || '—'}</td>
                              <td className="text-right tabular-nums">{i.unitPrice === null ? '—' : money(i.unitPrice)}</td>
                              <td className={clsx('text-right tabular-nums text-slate-500', i.unitPrice !== null && i.listPrice !== null && Math.abs(i.unitPrice - i.listPrice) > 0.5 && 'text-amber-600')}>{i.listPrice === null ? '—' : money(i.listPrice, '₺', 0)}</td>
                              <td className="text-right tabular-nums text-slate-500">{i.discount ? money(i.discount) : '—'}</td>
                              <td className="text-right tabular-nums">{money(i.revenue, '₺', 0)}</td>
                              <td className="text-right tabular-nums text-slate-500">{money(i.unitCost * i.qty)}</td>
                            </tr>
                          )))}
                        </tbody>
                      </table>
                    </div>

                    {unsaved > 0 && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Kaydedilmemiş {unsaved} değişiklik var (reçete, fiyat vb.). Stok düşümü kayıtlı reçetelere göre yapılmalı; önce alttaki <b>Kaydet</b> ile kaydedin veya vazgeçin.</p>}
                    <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
                      <span className="text-xs text-slate-500">{preview.reduce((a, d) => a + d.consumption.size, 0)} hammadde hareketi oluşacak · eşleştirmeler kaydedilir</span>
                      <Button variant="primary" icon={<Upload className="h-4 w-4" />} disabled={busy || unsaved > 0} onClick={run}>{busy ? 'Aktarılıyor…' : 'Aktar ve stoktan düş'}</Button>
                    </div>
                  </>
                ) : <EmptyState title="Aktarılacak satış yok">{names.length ? 'Önce ürün adlarını reçetelerle eşleştirin.' : 'Seçili sütunlarda satış satırı bulunamadı.'}</EmptyState>}
              </Card>
            )}
          </div>
        )}
      </ReadOnly>

      <Modal open={tplOpen} onClose={() => setTplOpen(false)} title="Sütun şablonu" size="sm" footer={<>
        <Button onClick={() => setTplOpen(false)}>Vazgeç</Button>
        <Button variant="primary" onClick={saveTemplate}>Kaydet</Button>
      </>}>
        <Field label="Şablon adı" hint="Aynı sütun adlarına sahip dosyalar yüklendiğinde bu eşleştirme otomatik uygulanır">
          <Input autoFocus value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="ör. Kasa Z raporu" onKeyDown={(e) => e.key === 'Enter' && void saveTemplate()} />
        </Field>
      </Modal>

      {manageOpen && <ManageModal saved={saved} templates={templates} pickItems={pickItems} canEdit={canOrders} onClose={() => setManageOpen(false)} onChanged={loadConfig} />}
      {dialog}
    </div>
  );
}

/** Kayıtlı POS eşleştirmeleri ve şablonları */
function ManageModal({ saved, templates, pickItems, canEdit, onClose, onChanged }: {
  saved: Map<string, PosMapping>; templates: PosTemplate[]; pickItems: PickItem[]; canEdit: boolean; onClose: () => void; onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const engine = useEngine();
  const [tab, setTab] = useState<'map' | 'tpl'>('map');
  const [q, setQ] = useState('');
  const list = [...saved.values()].filter((m) => !q || posKey(m.posName).includes(posKey(q)) || posKey(engine.product(m.productId ?? '')?.name ?? '').includes(posKey(q)));
  const act = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); toast(msg); await onChanged(); } catch (e) { toast((e as Error).message, 'err'); } };
  return (
    <Modal open onClose={onClose} title="POS eşleştirmeleri ve şablonlar" size="lg">
      <ReadOnly when={!canEdit}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Tabs value={tab} onChange={setTab} items={[{ value: 'map', label: `Ürün eşleştirmeleri (${saved.size})` }, { value: 'tpl', label: `Sütun şablonları (${templates.length})` }]} />
          {tab === 'map' && <SearchInput value={q} onChange={setQ} className="ml-auto w-56" placeholder="Ara…" />}
        </div>
        {tab === 'map' ? (
          list.length ? (
            <div className="max-h-[60vh] overflow-auto">
              <table className={tableCls}>
                <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="px-3 py-2">POS'taki ad</th><th className="px-3 py-2">Reçete</th><th className="px-3 py-2">Son değiştiren</th><th></th></tr></thead>
                <tbody>
                  {list.map((m) => (
                    <tr key={m.posKey}>
                      <td className="font-medium">{m.posName}</td>
                      <td className="w-72">
                        {m.ignored ? <span className="text-xs text-slate-500">Yok sayılıyor</span>
                          : <IngredientPicker value={m.productId ?? ''} ingredients={pickItems} noun="ürün" placeholder="Ürün ara…"
                              onChange={(id) => void act(() => api.savePosMappings([{ ...m, productId: id || null, ignored: false }]), 'Eşleştirme güncellendi')} />}
                      </td>
                      <td className="text-xs text-slate-500">{m.updatedBy || '—'}{m.updatedAt && ` · ${fmtDate(m.updatedAt.slice(0, 10))}`}</td>
                      <td className="text-right">
                        <IconButton title="Eşleştirmeyi sil (bir sonraki aktarımda yeniden sorulur)" className="hover:text-rose-600"
                          onClick={() => void act(() => api.deletePosMapping(m.posKey), 'Eşleştirme silindi')}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState title="Kayıtlı eşleştirme yok">İlk POS aktarımında yaptığınız eşleştirmeler burada listelenir.</EmptyState>
        ) : templates.length ? (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {templates.map((t) => (
              <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t.name}</p>
                  <p className="truncate text-xs text-slate-500">{Object.entries(t.config.columns ?? {}).map(([f, h]) => `${FIELD_LABELS[f as PosField]}: ${h}`).join(' · ')}</p>
                </div>
                <IconButton title="Şablonu sil" className="hover:text-rose-600" onClick={() => void act(() => api.deletePosTemplate(t.id), 'Şablon silindi')}><Trash2 className="h-3.5 w-3.5" /></IconButton>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="Kayıtlı şablon yok">Dosya yükledikten sonra "Şablon olarak kaydet" ile sütun eşleştirmesini saklayabilirsiniz.</EmptyState>}
      </ReadOnly>
    </Modal>
  );
}
