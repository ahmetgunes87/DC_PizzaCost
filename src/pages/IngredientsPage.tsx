import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, FileSpreadsheet, History, Plus, ScanLine, Trash2, Upload, Wheat } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { clsx } from 'clsx';
import { useEngine, useStore } from '../store';
import { affectedProducts, grossPackagePrice, usageIndex } from '../lib/calc';
import { fmtDate, money, pct, qty, today, trIncludes } from '../lib/format';
import { downloadPriceTemplate, readPriceList, type PriceImportRow } from '../lib/excel';
import {
  Badge, Button, Card, Field, IconButton, Input, Modal, NumInput, PageHeader, SearchInput, Select, Th, Textarea,
  Toggle, compare, tableCls, useConfirm, useReadOnly, useSort, useToast,
} from '../components/ui';
import { C, TooltipBox, axisProps } from '../components/charts';
import { RecordHistory } from '../components/AuditList';
import type { Ingredient, Unit } from '../types';
import { downloadIngredientTemplate, readIngredientSheet, type IngredientImportRow } from '../lib/ingredientImport';

import { AllergenEditor, NutritionEditor } from '../components/Allergens';
import { BarcodeScanner } from '../components/BarcodeScanner';

export const UNITS: Unit[] = ['g', 'ml', 'adet', 'bağ', 'cl', 'porsiyon'];

export function unitCostLabel(unitCost: number, unit: string) {
  if (unit === 'g') return `${money(unitCost * 1000)}/kg`;
  if (unit === 'ml') return `${money(unitCost * 1000)}/lt`;
  return `${money(unitCost)}/${unit}`;
}

function lastChange(i: Ingredient) {
  const h = i.priceHistory;
  if (h.length < 2) return null;
  const a = h[h.length - 2].price, b = h[h.length - 1].price;
  return a ? ((b - a) / a) * 100 : null;
}

type K = 'name' | 'group' | 'price' | 'unit' | 'updated' | 'used' | 'change';

export default function IngredientsPage() {
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [excelOpen, setExcelOpen] = useState(false);
  const { sort, toggle } = useSort<K>('name');
  const usage = useMemo(() => usageIndex(data), [data]);
  const groups = useMemo(() => [...new Set(data.ingredients.map((i) => i.group))].sort((a, b) => a.localeCompare(b, 'tr')), [data.ingredients]);

  const rows = data.ingredients
    .map((i) => ({ i, unit: engine.ingredientUnitCost(i.id), used: usage.get(`ingredient:${i.id}`)?.length ?? 0, change: lastChange(i) }))
    .filter((r) => trIncludes(r.i.name, q) && (!group || r.i.group === group) && (!unusedOnly || r.used === 0))
    .sort((a, b) => {
      const v = (r: typeof a) => ({ name: r.i.name, group: r.i.group, price: r.i.packagePrice, unit: r.unit, updated: r.i.updatedAt, used: r.used, change: r.change })[sort.key];
      const c = compare(v(a), v(b));
      return sort.dir === 'asc' ? c : -c;
    });

  const open = (id: string | null) => { if (id) setParams({ id }); else setParams({}); };

  return (
    <div>
      <PageHeader title="Hammaddeler" subtitle={`${data.ingredients.length} kalem · fiyat değiştirdiğinizde tüm reçeteler anında güncellenir ve fiyat geçmişi saklanır`}
        actions={<>
          <Link to="/alerjenler"><Button keepEnabled icon={<Wheat className="h-4 w-4" />}>Alerjen ve besin</Button></Link>
          <Button icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => setExcelOpen(true)}>Excel'den yükle</Button>
          <Button icon={<Upload className="h-4 w-4" />} onClick={() => setImportOpen(true)}>Fiyat listesi içe aktar</Button>
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => open(st.addIngredient({ group: group || 'Diğer' }))}>Yeni hammadde</Button>
        </>} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} className="w-64" />
        <Select keepEnabled value={group} onChange={(e) => setGroup(e.target.value)} className="w-56">
          <option value="">Tüm gruplar</option>
          {groups.map((g) => <option key={g} value={g}>{g} ({data.ingredients.filter((i) => i.group === g).length})</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><input type="checkbox" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} /> Reçetede kullanılmayanlar</label>
        <span className="ml-auto text-sm text-slate-500">{rows.length} kayıt</span>
      </div>
      <Card padded={false}>
        <div className="max-h-[calc(100vh-230px)] overflow-auto">
          <table className={clsx(tableCls, 'min-w-[1050px]')}>
            <thead><tr>
              <Th sortKey="name" sort={sort} onSort={toggle}>Hammadde</Th>
              <Th sortKey="group" sort={sort} onSort={toggle}>Grup</Th>
              <Th align="right">Paket</Th>
              <Th sortKey="price" sort={sort} onSort={toggle} align="right">Paket fiyatı (KDV hariç)</Th>
              <Th align="right">KDV / Fire</Th>
              <Th align="right">KDV+fire dahil</Th>
              <Th sortKey="unit" sort={sort} onSort={toggle} align="right">Birim maliyet</Th>
              <Th sortKey="change" sort={sort} onSort={toggle} align="right">Son değişim</Th>
              <Th sortKey="updated" sort={sort} onSort={toggle} align="right">Güncelleme</Th>
              <Th sortKey="used" sort={sort} onSort={toggle} align="right">Kullanım</Th>
            </tr></thead>
            <tbody>
              {rows.map(({ i, unit, used, change }) => (
                <tr key={i.id} className={clsx(i.packagePrice === 0 && 'bg-amber-50/60 dark:bg-amber-950/20')}>
                  <td><button className="text-left font-medium hover:text-brand-700 hover:underline" onClick={() => open(i.id)}>{i.name}</button></td>
                  <td className="text-slate-500">{i.group}</td>
                  <td className="text-right tabular-nums text-slate-500">{qty(i.packageSize)} {i.unit}</td>
                  <td className="w-40"><NumInput compact value={i.packagePrice} suffix="₺" onChange={(v) => v !== null && st.setIngredientPrice(i.id, v)} /></td>
                  <td className="text-right text-xs text-slate-500">%{i.vatPct}{i.wastePct ? ` · +%${qty(i.wastePct)}` : ''}</td>
                  <td className="text-right tabular-nums">{money(grossPackagePrice(i))}</td>
                  <td className="text-right font-medium tabular-nums">{unitCostLabel(unit, i.unit)}</td>
                  <td className="text-right">{change !== null ? <Badge tone={change > 0 ? 'red' : 'green'}>{change > 0 ? '▲' : '▼'} {pct(Math.abs(change))}</Badge> : <span className="text-slate-300">—</span>}</td>
                  <td className="text-right text-xs tabular-nums text-slate-500">{fmtDate(i.updatedAt)}</td>
                  <td className="text-right tabular-nums">{used ? used : <span className="text-slate-300">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {openId && <IngredientModal id={openId} onClose={() => open(null)} groups={groups} />}
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <ExcelAddModal open={excelOpen} onClose={() => setExcelOpen(false)} />
    </div>
  );
}

function IngredientModal({ id, onClose, groups }: { id: string; onClose: () => void; groups: string[] }) {
  const data = useStore();
  const engine = useEngine();
  const st = useStore.getState();
  const { confirm, dialog } = useConfirm();
  const i = data.ingredients.find((x) => x.id === id);
  const [newPrice, setNewPrice] = useState<number | null>(null);
  const [newDate, setNewDate] = useState(today());
  const [note, setNote] = useState('');
  const usage = useMemo(() => usageIndex(data).get(`ingredient:${id}`) ?? [], [data, id]);
  const affected = useMemo(() => affectedProducts(data, new Set([id])), [data, id]);
  if (!i) return null;
  const up = (p: Partial<Ingredient>) => st.updateIngredient(i.id, p);
  const hist = [...i.priceHistory].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <Modal open onClose={onClose} title={i.name} size="xl" footer={<>
      <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} className="mr-auto" onClick={async () => {
        if (await confirm(usage.length ? `Bu hammadde ${usage.length} reçetede kullanılıyor; silinirse o satırlar maliyetsiz kalır. Silinsin mi?` : 'Hammadde silinsin mi?')) { st.deleteIngredient(i.id); onClose(); }
      }}>Sil</Button>
      <Button variant="primary" onClick={onClose}>Tamam</Button>
    </>}>
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-3">
          <Field label="Ad"><Input value={i.name} onChange={(e) => up({ name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Grup">
              <Input list="ing-groups" value={i.group} onChange={(e) => up({ group: e.target.value })} />
              <datalist id="ing-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
            </Field>
            <Field label="Tedarikçi"><Input value={i.supplier} onChange={(e) => up({ supplier: e.target.value })} list="sup-list" />
              <datalist id="sup-list">{data.suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Paket miktarı"><NumInput value={i.packageSize} digits={3} onChange={(v) => v && v > 0 && up({ packageSize: v })} /></Field>
            <Field label="Birim"><Select value={i.unit} onChange={(e) => up({ unit: e.target.value as Unit })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select></Field>
            <Field label="Paket fiyatı (KDV hariç)"><NumInput value={i.packagePrice} onChange={(v) => v !== null && up({ packagePrice: v })} suffix="₺" /></Field>
            <Field label="KDV %"><NumInput value={i.vatPct} onChange={(v) => up({ vatPct: v ?? 0 })} /></Field>
            <Field label="Fire / ek pay %" hint="Paket fiyatına eklenir"><NumInput value={i.wastePct} onChange={(v) => up({ wastePct: v ?? 0 })} /></Field>
            <Field label="Birim maliyet"><div className="flex h-9 items-center justify-end rounded-lg bg-slate-50 px-3 text-sm font-semibold tabular-nums dark:bg-slate-800">{unitCostLabel(engine.ingredientUnitCost(i.id), i.unit)}</div></Field>
          </div>
          <Field label="Notlar"><Textarea value={i.notes} onChange={(e) => up({ notes: e.target.value })} /></Field>
          <div className="rounded-lg p-3 ring-1 ring-slate-200 dark:ring-slate-800">
            <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-400">Alerjenler</p>
            <AllergenEditor value={i.allergens} onChange={(v) => up({ allergens: v })} />
            <p className="mb-2 mt-3 text-xs font-medium text-slate-600 dark:text-slate-400">Besin değeri</p>
            <NutritionEditor ing={i} onChange={(v) => up({ nutrition: v })} />
          </div>
          <BarcodeEditor ing={i} onChange={(barcodes) => up({ barcodes })} />
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">Kullanıldığı reçeteler ({usage.length}) · etkilediği ürün: {affected.size}</p>
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
              {usage.map((u, k) => (
                <Link key={k} to={u.kind === 'product' ? `/urunler/${u.id}` : u.kind === 'sub' ? `/ara-receteler/${u.id}` : '/toppingler'} onClick={onClose}>
                  <Badge tone={u.kind === 'sub' ? 'blue' : u.kind === 'topping' ? 'amber' : 'slate'}>{u.name} · {qty(u.qty)} {i.unit}</Badge>
                </Link>
              ))}
              {!usage.length && <span className="text-sm text-slate-500">Hiçbir reçetede kullanılmıyor.</span>}
            </div>
          </div>
        </div>
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4" /> Fiyat geçmişi</p>
          {hist.length > 1 ? (
            <div className="h-44">
              <ResponsiveContainer>
                <LineChart data={hist} margin={{ left: -8, right: 12, top: 8 }}>
                  <CartesianGrid vertical={false} stroke={C.grid} />
                  <XAxis dataKey="date" {...axisProps} tickFormatter={fmtDate} />
                  <YAxis {...axisProps} domain={['auto', 'auto']} />
                  <Tooltip content={({ active, payload }) => active && payload?.[0] ? <TooltipBox title={fmtDate(payload[0].payload.date)} rows={[{ label: 'Fiyat', value: money(payload[0].payload.price) }, ...(payload[0].payload.note ? [{ label: payload[0].payload.note, value: '' }] : [])]} /> : null} />
                  <Line isAnimationActive={false} type="monotone" dataKey="price" stroke={C.s1} strokeWidth={2} dot={{ r: 4, fill: C.s1, stroke: C.surface, strokeWidth: 2 }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500 dark:bg-slate-800">Fiyat güncellendikçe değişim grafiği burada oluşur.</p>}
          <div className="rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
            <div className="grid grid-cols-[1fr_1fr_1.4fr_auto] items-end gap-2 border-b border-slate-100 p-2 dark:border-slate-800">
              <Field label="Tarih"><Input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className="h-8" /></Field>
              <Field label="Yeni fiyat"><NumInput compact value={newPrice} onChange={setNewPrice} allowEmpty suffix="₺" /></Field>
              <Field label="Not"><Input value={note} onChange={(e) => setNote(e.target.value)} className="h-8" placeholder="ör. Metro faturası" /></Field>
              <Button size="sm" variant="primary" disabled={newPrice === null} onClick={() => { st.setIngredientPrice(i.id, newPrice!, note || undefined, newDate); setNewPrice(null); setNote(''); }}>Kaydet</Button>
            </div>
            <table className={tableCls}>
              <tbody>
                {[...hist].reverse().map((h, k, arr) => {
                  const prev = arr[k + 1];
                  const ch = prev && prev.price ? ((h.price - prev.price) / prev.price) * 100 : null;
                  return (
                    <tr key={h.date + k}>
                      <td className="text-xs tabular-nums text-slate-500">{fmtDate(h.date)}</td>
                      <td className="text-right tabular-nums">{money(h.price)}</td>
                      <td className="text-right">{ch !== null && ch !== 0 && <Badge tone={ch > 0 ? 'red' : 'green'}>{ch > 0 ? '+' : ''}{pct(ch)}</Badge>}</td>
                      <td className="text-xs text-slate-500">{h.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="mt-5"><RecordHistory entity="ingredients" entityId={i.id} title="Kim, ne zaman değiştirdi" /></div>
      {dialog}
    </Modal>
  );
}

/** Hammadde barkodları: kamerayla okut veya yaz; aynı barkod iki hammaddede olamaz */
function BarcodeEditor({ ing, onChange }: { ing: Ingredient; onChange: (v: string[]) => void }) {
  const ingredients = useStore((s) => s.ingredients);
  const toast = useToast();
  const ro = useReadOnly();
  const [scan, setScan] = useState(false);
  const [text, setText] = useState('');
  const list = ing.barcodes ?? [];
  const add = (code: string) => {
    const c = code.trim().replace(/\s+/g, '');
    if (!/^[0-9A-Za-z\-.]{3,40}$/.test(c)) { toast('Geçersiz barkod', 'err'); return; }
    if (list.includes(c)) return;
    const other = ingredients.find((x) => x.id !== ing.id && x.barcodes?.includes(c));
    if (other) { toast(`Bu barkod "${other.name}" hammaddesinde kayıtlı`, 'err'); return; }
    onChange([...list, c]);
    setText('');
  };
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">Barkodlar</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {list.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 font-mono text-xs dark:bg-slate-800">
            {c}{!ro && <button title="Kaldır" className="text-slate-400 hover:text-rose-600" onClick={() => onChange(list.filter((x) => x !== c))}>×</button>}
          </span>
        ))}
        {!list.length && <span className="text-xs text-slate-500">Barkod yok. e-Faturadan işlenen satırların barkodu otomatik eklenir.</span>}
      </div>
      {!ro && <div className="mt-2 flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(text); } }} placeholder="Barkod yazın" className="h-8 flex-1 font-mono text-xs" />
        <Button size="sm" disabled={!text.trim()} onClick={() => add(text)}>Ekle</Button>
        <Button size="sm" icon={<ScanLine className="h-3.5 w-3.5" />} onClick={() => setScan(true)}>Okut</Button>
      </div>}
      <BarcodeScanner open={scan} onClose={() => setScan(false)} onCode={add} title={`${ing.name} · barkod`} />
    </div>
  );
}

const normalize = (s: string) => s.toLocaleLowerCase('tr').replace(/[çğıöşü]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[c] ?? c).replace(/[^a-z0-9]/g, '');

function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const data = useStore();
  const st = useStore.getState();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<(PriceImportRow & { ingredientId: string })[]>([]);
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');

  const match = (name: string) => {
    const n = normalize(name);
    const exact = data.ingredients.find((i) => normalize(i.name) === n);
    if (exact) return exact.id;
    const part = data.ingredients.find((i) => { const m = normalize(i.name); return m.length > 3 && (m.includes(n) || n.includes(m)); });
    return part?.id ?? '';
  };

  return (
    <Modal open={open} onClose={onClose} title="Fiyat listesi içe aktar" size="xl" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!rows.some((r) => r.ingredientId)} onClick={() => {
        const ok = rows.filter((r) => r.ingredientId);
        ok.forEach((r) => st.setIngredientPrice(r.ingredientId, r.price, note || 'Toplu içe aktarma', date));
        toast(`${ok.length} hammaddenin fiyatı güncellendi — kalıcı olması için Kaydet ile onaylayın`);
        setRows([]); onClose();
      }}>{rows.filter((r) => r.ingredientId).length} fiyatı güncelle</Button>
    </>}>
      <div className="flex flex-wrap items-end gap-3">
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const list = await readPriceList(f);
            setRows(list.map((r) => ({ ...r, ingredientId: match(r.name) })));
            if (!list.length) toast('Dosyada fiyat satırı bulunamadı', 'err');
          } catch { toast('Dosya okunamadı', 'err'); }
          e.target.value = '';
        }} />
        <Button variant="primary" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => fileRef.current?.click()}>Excel / CSV seç</Button>
        <Button icon={<Download className="h-4 w-4" />} onClick={() => downloadPriceTemplate(data)}>Güncel listeyi şablon olarak indir</Button>
        <Field label="Fiyat tarihi"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" /></Field>
        <Field label="Not"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ör. Eylül Metro listesi" className="w-56" /></Field>
      </div>
      <p className="mt-2 text-xs text-slate-500">Dosyada "Hammadde/Ürün adı" ve "Fiyat" sütunları olmalı. Fiyatlar KDV hariç paket fiyatı olarak alınır. İsimler otomatik eşleştirilir, gerekirse elle düzeltin.</p>
      {rows.length > 0 && (
        <div className="mt-3 max-h-[45vh] overflow-y-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
          <table className={tableCls}>
            <thead><tr className="text-left text-xs uppercase text-slate-500"><th className="px-3 py-2">Dosyadaki ad</th><th className="px-3 py-2">Eşleşen hammadde</th><th className="px-3 py-2 text-right">Mevcut</th><th className="px-3 py-2 text-right">Yeni</th><th className="px-3 py-2 text-right">Değişim</th><th></th></tr></thead>
            <tbody>
              {rows.map((r, k) => {
                const ing = data.ingredients.find((i) => i.id === r.ingredientId);
                const ch = ing && ing.packagePrice ? ((r.price - ing.packagePrice) / ing.packagePrice) * 100 : null;
                return (
                  <tr key={k} className={clsx(!r.ingredientId && 'bg-amber-50/60 dark:bg-amber-950/20')}>
                    <td>{r.name}</td>
                    <td><Select className="h-8" value={r.ingredientId} onChange={(e) => setRows(rows.map((x, j) => j === k ? { ...x, ingredientId: e.target.value } : x))}>
                      <option value="">— atla —</option>
                      {data.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </Select></td>
                    <td className="text-right tabular-nums">{money(ing?.packagePrice)}</td>
                    <td className="text-right font-medium tabular-nums">{money(r.price)}</td>
                    <td className="text-right">{ch !== null && <Badge tone={ch > 0 ? 'red' : ch < 0 ? 'green' : 'slate'}>{ch > 0 ? '+' : ''}{pct(ch)}</Badge>}</td>
                    <td><IconButton title="Kaldır" onClick={() => setRows(rows.filter((_, j) => j !== k))}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

const sizeLabel = (r: { unit: string; packageSize: number }) =>
  r.unit === 'g' && r.packageSize >= 1000 ? `${qty(r.packageSize / 1000)} kg` : r.unit === 'ml' && r.packageSize >= 1000 ? `${qty(r.packageSize / 1000)} lt` : `${qty(r.packageSize)} ${r.unit}`;

/** Excel'den toplu hammadde ekleme; aynı adlı mevcut hammaddeler isteğe bağlı güncellenir */
function ExcelAddModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const data = useStore();
  const st = useStore.getState();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<IngredientImportRow[]>([]);
  const [update, setUpdate] = useState(true);
  const close = () => { setRows([]); onClose(); };

  const valid = rows.filter((r) => !r.error);
  const added = valid.filter((r) => !r.existingId);
  const updated = update ? valid.filter((r) => r.existingId) : [];

  const apply = () => {
    const def = st.settings.defaultVatPct;
    for (const r of added) {
      st.addIngredient({
        name: r.name, group: r.group ?? 'Diğer', unit: r.unit, packageSize: r.packageSize, packagePrice: r.packagePrice ?? 0,
        vatPct: r.vatPct ?? def, wastePct: r.wastePct ?? 0, supplier: r.supplier ?? '', notes: r.notes ?? '', barcodes: r.barcodes,
      });
    }
    for (const r of updated) {
      const cur = data.ingredients.find((i) => i.id === r.existingId);
      if (!cur) continue;
      st.updateIngredient(r.existingId!, {
        unit: r.unit, packageSize: r.packageSize,
        ...(r.group !== null && { group: r.group }),
        ...(r.packagePrice !== null && { packagePrice: r.packagePrice }),
        ...(r.vatPct !== null && { vatPct: r.vatPct }),
        ...(r.wastePct !== null && { wastePct: r.wastePct }),
        ...(r.supplier !== null && { supplier: r.supplier }),
        ...(r.notes !== null && { notes: r.notes }),
        ...(r.barcodes.length && { barcodes: [...new Set([...(cur.barcodes ?? []), ...r.barcodes])] }),
      });
    }
    toast(`${added.length} hammadde eklendi${updated.length ? `, ${updated.length} güncellendi` : ''} — kalıcı olması için Kaydet ile onaylayın`);
    close();
  };

  return (
    <Modal open={open} onClose={close} title="Excel'den hammadde yükle" size="xl" footer={<>
      <Button onClick={close}>Vazgeç</Button>
      <Button variant="primary" disabled={!added.length && !updated.length} onClick={apply}>
        {added.length} ekle{updated.length ? ` · ${updated.length} güncelle` : ''}
      </Button>
    </>}>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label="Hammadde Excel dosyası" onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const list = await readIngredientSheet(f, data.ingredients);
            setRows(list);
            if (!list.length) toast('Dosyada hammadde satırı bulunamadı', 'err');
          } catch { toast('Dosya okunamadı', 'err'); }
          e.target.value = '';
        }} />
        <Button variant="primary" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => fileRef.current?.click()}>Excel / CSV seç</Button>
        <Button keepEnabled icon={<Download className="h-4 w-4" />} onClick={() => downloadIngredientTemplate(data.ingredients, data.settings.defaultVatPct)}>Şablon indir</Button>
        <Toggle checked={update} onChange={setUpdate} label="Aynı adlı mevcut hammaddeleri güncelle" />
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Sütunlar: <b>Hammadde</b> (zorunlu), Grup, Birim (g, kg, ml, lt, adet, bağ, porsiyon), Paket miktarı (ör. 25 veya "25 kg"),
        Paket fiyatı (KDV hariç), KDV %, Fire %, Tedarikçi, Barkod, Not. Boş bırakılan alanlar varsayılanla doldurulur
        (birim yoksa adet, KDV yoksa ayarlardaki oran). kg ve lt otomatik olarak g ve ml'ye çevrilir.
      </p>
      {rows.length > 0 && (
        <div className="mt-3 max-h-[50vh] overflow-y-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
          <table className={tableCls}>
            <thead><tr className="text-left text-xs uppercase text-slate-500">
              <th className="px-3 py-2">Durum</th><th className="px-3 py-2">Hammadde</th><th className="px-3 py-2">Grup</th>
              <th className="px-3 py-2 text-right">Paket</th><th className="px-3 py-2 text-right">Paket fiyatı</th>
              <th className="px-3 py-2 text-right">KDV</th><th className="px-3 py-2 text-right">Fire</th><th className="px-3 py-2">Tedarikçi</th><th></th>
            </tr></thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k} className={clsx(r.error && 'bg-rose-50/60 dark:bg-rose-950/20', !r.error && r.existingId && !update && 'opacity-50')}>
                  <td>{r.error ? <Badge tone="red">Hatalı</Badge> : r.existingId ? <Badge tone={update ? 'amber' : 'slate'}>{update ? 'Güncellenecek' : 'Atlanacak'}</Badge> : <Badge tone="green">Yeni</Badge>}</td>
                  <td>{r.name}{r.error && <div className="text-xs text-rose-600">Satır {r.line}: {r.error}</div>}</td>
                  <td>{r.group ?? <span className="text-slate-400">Diğer</span>}</td>
                  <td className="text-right tabular-nums">{sizeLabel(r)}</td>
                  <td className="text-right tabular-nums">{r.packagePrice === null ? <span className="text-slate-400">—</span> : money(r.packagePrice)}</td>
                  <td className="text-right tabular-nums">{r.vatPct === null ? <span className="text-slate-400">—</span> : pct(r.vatPct)}</td>
                  <td className="text-right tabular-nums">{r.wastePct === null ? <span className="text-slate-400">—</span> : pct(r.wastePct)}</td>
                  <td>{r.supplier}</td>
                  <td><IconButton title="Kaldır" onClick={() => setRows(rows.filter((_, j) => j !== k))}><Trash2 className="h-3.5 w-3.5" /></IconButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
