import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBranchIngredients } from '../lib/branchStock';
import { ArrowDown, ArrowUp, CloudOff, ListOrdered, Minus, PackagePlus, Plus, ClipboardCheck, ScanLine, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { api } from '../lib/api';
import { useBranch } from '../lib/branch';
import { fmtStock, inputUnits } from '../lib/stock';
import { ingredientByBarcode } from '../lib/invoice';
import { money, today, trIncludes, uid } from '../lib/format';
import { BarcodeScanner } from '../components/BarcodeScanner';
import { IngredientPicker } from '../components/IngredientPicker';
import { Badge, Button, EmptyState, Field, Input, Modal, NumInput, Select, Tabs, useConfirm, useToast } from '../components/ui';
import type { Ingredient, StockRow } from '../types';

interface Template { id: string; name: string; items: { ingredientId: string; section?: string }[] }

/** Telefonda tarayıcı kapansa da kaybolmayan taslak (şube bazında) */
function useDraft<T>(key: string, init: T): [T, (v: T | ((p: T) => T)) => void, () => void] {
  const branch = useBranch((s) => s.current);
  const k = `costapp.${key}.${branch || 'main'}`;
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(k); return s ? (JSON.parse(s) as T) : init; } catch { return init; } });
  const set = useCallback((x: T | ((p: T) => T)) => setV((p) => {
    const n = typeof x === 'function' ? (x as (p: T) => T)(p) : x;
    try { localStorage.setItem(k, JSON.stringify(n)); } catch { /* dolu / özel pencere */ }
    return n;
  }), [k]);
  const clear = useCallback(() => { try { localStorage.removeItem(k); } catch { /* yok */ } setV(init); }, [k]); // eslint-disable-line react-hooks/exhaustive-deps
  return [v, set, clear];
}

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    window.addEventListener('online', a); window.addEventListener('offline', b);
    return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b); };
  }, []);
  return on;
}

/** Telefon için sade sayım ve mal girişi (barkod okutarak) */
export default function MobilePage() {
  const [tab, setTab] = useState<'count' | 'receive'>('count');
  const online = useOnline();
  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-3 flex items-center gap-2">
        <Tabs value={tab} onChange={setTab} items={[{ value: 'count', label: 'Sayım' }, { value: 'receive', label: 'Mal girişi' }]} />
        {!online && <Badge tone="amber" className="ml-auto"><CloudOff className="mr-1 inline h-3 w-3" />Çevrimdışı · taslak saklanıyor</Badge>}
      </div>
      {tab === 'count' ? <MobileCount online={online} /> : <MobileReceive online={online} />}
    </div>
  );
}

// ------------------------------------------------------------------ sayım
function MobileCount({ online }: { online: boolean }) {
  const ingredients = useBranchIngredients(); // minimum stok seçili şubeye özel
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [stock, setStock] = useState<Map<string, number>>(new Map());
  const [templates, setTemplates] = useState<Template[]>([]);
  const [draft, setDraft, clearDraft] = useDraft<{ source: string; date: string; values: Record<string, { v: number | null; u: number }>; extra: string[] }>('mcount', { source: 'tracked', date: today(), values: {}, extra: [] });
  const [scan, setScan] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [editTpl, setEditTpl] = useState<Template | null>(null);
  const refs = useRef(new Map<string, HTMLDivElement>());

  const loadAll = useCallback(async () => {
    try {
      const [s, t] = await Promise.all([api.stock(), api.countTemplates()]);
      setStock(new Map(s.map((r: StockRow) => [r.ingredientId, r.qty])));
      setTemplates(t);
    } catch (e) { toast((e as Error).message, 'err'); }
  }, [toast]);
  useEffect(() => { void loadAll(); }, [loadAll]);

  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const groups = useMemo(() => [...new Set(ingredients.map((i) => i.group))].sort((a, b) => a.localeCompare(b, 'tr')), [ingredients]);
  // sayım listesi: şablon sırası, grup veya takip edilenler (+ okutulup eklenenler)
  const list = useMemo(() => {
    const out: { ing: Ingredient; section: string }[] = [];
    const tpl = templates.find((t) => `tpl:${t.id}` === draft.source);
    if (tpl) tpl.items.forEach((x) => { const i = byId.get(x.ingredientId); if (i) out.push({ ing: i, section: x.section ?? '' }); });
    else if (draft.source.startsWith('group:')) ingredients.filter((i) => i.group === draft.source.slice(6)).sort((a, b) => a.name.localeCompare(b.name, 'tr')).forEach((i) => out.push({ ing: i, section: '' }));
    else ingredients.filter((i) => stock.has(i.id) || i.minStock).sort((a, b) => a.group.localeCompare(b.group, 'tr') || a.name.localeCompare(b.name, 'tr')).forEach((i) => out.push({ ing: i, section: i.group }));
    for (const id of draft.extra) if (!out.some((x) => x.ing.id === id) && byId.get(id)) out.push({ ing: byId.get(id)!, section: 'Okutulanlar' });
    return out;
  }, [templates, draft.source, draft.extra, ingredients, byId, stock]);
  const shown = list.filter((x) => trIncludes(x.ing.name, q));
  const filled = Object.entries(draft.values).filter(([id, x]) => x.v !== null && x.v !== undefined && byId.has(id));

  const setVal = (id: string, p: Partial<{ v: number | null; u: number }>) => setDraft((d) => ({ ...d, values: { ...d.values, [id]: { ...(d.values[id] ?? { v: null, u: 0 }), ...p } } }));
  const onCode = (code: string) => {
    const ing = ingredientByBarcode(ingredients, code);
    if (!ing) { toast(`Barkod tanımlı değil: ${code}. Hammadde sayfasından barkodu ekleyin.`, 'err'); return; }
    if (!list.some((x) => x.ing.id === ing.id)) setDraft((d) => ({ ...d, extra: [...d.extra, ing.id] }));
    setQ('');
    setTimeout(() => {
      const el = refs.current.get(ing.id);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.querySelector('input')?.focus();
    }, 150);
  };

  const submit = async () => {
    const counts = filled.map(([id, x]) => { const ing = byId.get(id)!; return { ingredientId: id, counted: Math.round((x.v ?? 0) * (inputUnits(ing)[x.u]?.factor ?? 1) * 1e6) / 1e6 }; });
    if (!(await confirm(`${draft.date} tarihli ${counts.length} kalem sayım kaydedilsin mi? Sistem stoğu sayılan miktara eşitlenir.`, { title: 'Sayımı kaydet', okLabel: 'Kaydet', tone: 'primary' }))) return;
    setBusy(true);
    try {
      await api.stockCount({ date: draft.date, note: 'Mobil sayım', counts });
      toast(`${counts.length} kalem sayım kaydedildi`);
      clearDraft();
      void loadAll();
    } catch (e) {
      toast(online ? (e as Error).message : 'Bağlantı yok: sayım telefonda saklandı, bağlantı gelince tekrar kaydedin.', 'err');
    } finally { setBusy(false); }
  };

  let lastSection = '';
  return (
    <div className="pb-28">
      <div className="mb-3 grid grid-cols-[1fr_auto] gap-2">
        <Select keepEnabled value={draft.source} onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value }))}>
          <option value="tracked">Stoğu takip edilenler (gruba göre)</option>
          {templates.length > 0 && <optgroup label="Sayım şablonları (raf sırası)">{templates.map((t) => <option key={t.id} value={`tpl:${t.id}`}>{t.name} ({t.items.length})</option>)}</optgroup>}
          <optgroup label="Grup">{groups.map((g) => <option key={g} value={`group:${g}`}>{g}</option>)}</optgroup>
        </Select>
        <Button keepEnabled icon={<ListOrdered className="h-4 w-4" />} title="Sayım şablonları" onClick={() => setEditTpl(templates.find((t) => `tpl:${t.id}` === draft.source) ?? { id: '', name: '', items: list.map((x) => ({ ingredientId: x.ing.id, section: x.section })) })}>Şablon</Button>
      </div>
      <div className="mb-3 grid grid-cols-[150px_1fr] gap-2">
        <Input keepEnabled type="date" value={draft.date} max={today()} onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))} />
        <Input keepEnabled value={q} onChange={(e) => setQ(e.target.value)} placeholder="Listede ara…" />
      </div>
      {shown.length ? (
        <div className="space-y-2">
          {shown.map(({ ing, section }) => {
            const units = inputUnits(ing);
            const val = draft.values[ing.id];
            const head = section && section !== lastSection ? section : null;
            lastSection = section;
            return (
              <div key={ing.id}>
                {head && <p className="mb-1 mt-4 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{head}</p>}
                <div ref={(el) => { if (el) refs.current.set(ing.id, el); }} className={clsx('rounded-xl bg-white p-3 ring-1 dark:bg-slate-900', val?.v !== null && val?.v !== undefined ? 'ring-emerald-400' : 'ring-slate-200 dark:ring-slate-800')}>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-medium">{ing.name}</p>
                    <p className="shrink-0 text-xs text-slate-500">Sistem: {fmtStock(stock.get(ing.id) ?? 0, ing.unit)}</p>
                  </div>
                  <div className="mt-2 grid grid-cols-[1fr_130px] gap-2">
                    <NumInput keepEnabled allowEmpty digits={3} value={val?.v ?? null} onChange={(v) => setVal(ing.id, { v })} className="h-11 text-lg" />
                    <Select keepEnabled className="h-11" value={val?.u ?? 0} onChange={(e) => setVal(ing.id, { u: Number(e.target.value) })}>{units.map((u, k) => <option key={k} value={k}>{u.label}</option>)}</Select>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : <EmptyState title="Liste boş">Barkod okutarak veya listeden seçerek sayıma başlayın.</EmptyState>}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 p-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-xl gap-2">
          <Button keepEnabled className="h-12 flex-1" icon={<ScanLine className="h-5 w-5" />} onClick={() => setScan(true)}>Barkod okut</Button>
          <Button variant="primary" className="h-12 flex-1" icon={<ClipboardCheck className="h-5 w-5" />} disabled={!filled.length || busy} onClick={submit}>{filled.length} kalemi kaydet</Button>
        </div>
        {filled.length > 0 && <p className="mx-auto mt-1 max-w-xl text-center text-[11px] text-slate-500">Taslak bu telefonda saklanıyor · <button className="underline" onClick={async () => { if (await confirm('Sayım taslağı silinsin mi?')) clearDraft(); }}>temizle</button></p>}
      </div>
      <BarcodeScanner open={scan} onClose={() => setScan(false)} onCode={onCode} />
      {editTpl && <TemplateModal tpl={editTpl} onClose={() => setEditTpl(null)} onSaved={(t) => { setEditTpl(null); void loadAll(); setDraft((d) => ({ ...d, source: `tpl:${t.id}` })); }} onDeleted={() => { setEditTpl(null); void loadAll(); setDraft((d) => ({ ...d, source: 'tracked' })); }} />}
      {dialog}
    </div>
  );
}

function TemplateModal({ tpl, onClose, onSaved, onDeleted }: { tpl: Template; onClose: () => void; onSaved: (t: Template) => void; onDeleted: () => void }) {
  const ingredients = useStore((s) => s.ingredients);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [name, setName] = useState(tpl.name);
  const [items, setItems] = useState(tpl.items.map((x) => ({ ...x, key: uid('i') })));
  const [pick, setPick] = useState('');
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const move = (k: number, d: number) => setItems((l) => { const n = [...l]; const [x] = n.splice(k, 1); n.splice(k + d, 0, x); return n; });
  const save = async () => {
    try { onSaved(await api.saveCountTemplate({ id: tpl.id || undefined, name, items: items.map(({ ingredientId, section }) => ({ ingredientId, section })) })); toast('Şablon kaydedildi'); } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Modal open onClose={onClose} title={tpl.id ? 'Sayım şablonu' : 'Yeni sayım şablonu'} size="lg" footer={<>
      {tpl.id && <Button variant="danger" className="mr-auto" onClick={async () => { if (await confirm('Şablon silinsin mi?')) { try { await api.deleteCountTemplate(tpl.id); onDeleted(); } catch (e) { toast((e as Error).message, 'err'); } } }}>Sil</Button>}
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!name.trim() || !items.length} onClick={save}>Kaydet</Button>
    </>}>
      <Field label="Şablon adı"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. Soğuk oda + kuru depo" /></Field>
      <p className="mb-2 mt-3 text-xs text-slate-500">Depoda yürüdüğünüz sıraya göre dizin. "Bölüm" yazdığınız satırdan itibaren başlık olarak görünür (ör. Raf 1, Soğuk oda).</p>
      <div className="max-h-[50vh] space-y-1 overflow-y-auto">
        {items.map((x, k) => (
          <div key={x.key} className="flex items-center gap-2 rounded-lg px-2 py-1 ring-1 ring-slate-200 dark:ring-slate-800">
            <span className="w-6 text-right text-xs tabular-nums text-slate-400">{k + 1}</span>
            <span className="min-w-0 flex-1 truncate text-sm">{byId.get(x.ingredientId)?.name ?? '— silinmiş —'}</span>
            <Input value={x.section ?? ''} onChange={(e) => setItems((l) => l.map((y) => (y.key === x.key ? { ...y, section: e.target.value } : y)))} placeholder="Bölüm" className="h-7 w-28 text-xs" />
            <button className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={k === 0} onClick={() => move(k, -1)}><ArrowUp className="h-3.5 w-3.5" /></button>
            <button className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={k === items.length - 1} onClick={() => move(k, 1)}><ArrowDown className="h-3.5 w-3.5" /></button>
            <button className="p-1 text-slate-400 hover:text-rose-600" onClick={() => setItems((l) => l.filter((y) => y.key !== x.key))}><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        ))}
      </div>
      <div className="mt-2"><IngredientPicker value={pick} ingredients={ingredients.filter((i) => !items.some((x) => x.ingredientId === i.id))} placeholder="Hammadde ekle…"
        onChange={(id) => { if (id) setItems((l) => [...l, { ingredientId: id, key: uid('i') }]); setPick(''); }} /></div>
      {dialog}
    </Modal>
  );
}

// ------------------------------------------------------------------ mal girişi
function MobileReceive({ online }: { online: boolean }) {
  const ingredients = useStore((s) => s.ingredients);
  const suppliers = useStore((s) => s.suppliers);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [draft, setDraft, clearDraft] = useDraft<{ date: string; supplierId: string; invoiceNo: string; rows: { key: string; ingredientId: string; packs: number; price: number | null }[] }>('mrecv', { date: today(), supplierId: '', invoiceNo: '', rows: [] });
  const [scan, setScan] = useState(false);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const rows = draft.rows.filter((r) => byId.has(r.ingredientId));

  const addIng = (id: string) => setDraft((d) => {
    const ex = d.rows.find((r) => r.ingredientId === id);
    if (ex) return { ...d, rows: d.rows.map((r) => (r === ex ? { ...r, packs: r.packs + 1 } : r)) };
    return { ...d, rows: [{ key: uid('r'), ingredientId: id, packs: 1, price: byId.get(id)?.packagePrice ?? null }, ...d.rows] };
  });
  const onCode = (code: string) => {
    const ing = ingredientByBarcode(ingredients, code);
    if (ing) { addIng(ing.id); toast(`${ing.name} +1 paket`); } else setUnknown(code);
  };
  const upd = (key: string, p: Partial<{ packs: number; price: number | null }>) => setDraft((d) => ({ ...d, rows: d.rows.map((r) => (r.key === key ? { ...r, ...p } : r)) }));

  const submit = async () => {
    const list = rows.filter((r) => r.packs > 0).map((r) => {
      const ing = byId.get(r.ingredientId)!;
      return { date: draft.date, type: 'purchase' as const, ingredientId: ing.id, qty: r.packs * ing.packageSize, unitPrice: r.price, note: 'Mobil mal girişi',
        supplierId: draft.supplierId || null, invoiceNo: draft.invoiceNo.trim() || null, invoiceDate: draft.invoiceNo.trim() ? draft.date : null };
    });
    if (!(await confirm(`${list.length} kalem mal girişi kaydedilsin mi?`, { title: 'Mal girişi', okLabel: 'Kaydet', tone: 'primary' }))) return;
    setBusy(true);
    try {
      await api.addMovements(list);
      toast(`${list.length} kalem stoğa girdi`);
      clearDraft();
    } catch (e) {
      toast(online ? (e as Error).message : 'Bağlantı yok: giriş telefonda saklandı, bağlantı gelince tekrar kaydedin.', 'err');
    } finally { setBusy(false); }
  };

  return (
    <div className="pb-28">
      <div className="mb-3 grid grid-cols-2 gap-2">
        <Field label="Tarih"><Input keepEnabled type="date" value={draft.date} max={today()} onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))} /></Field>
        <Field label="Tedarikçi"><Select keepEnabled value={draft.supplierId} onChange={(e) => setDraft((d) => ({ ...d, supplierId: e.target.value }))}>
          <option value="">— Seçilmedi —</option>{[...suppliers].sort((a, b) => a.name.localeCompare(b.name, 'tr')).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select></Field>
        <Field label="Fatura / irsaliye no" className="col-span-2"><Input keepEnabled value={draft.invoiceNo} onChange={(e) => setDraft((d) => ({ ...d, invoiceNo: e.target.value }))} /></Field>
      </div>
      <div className="mb-3"><IngredientPicker value="" ingredients={ingredients} placeholder="Hammadde ara ve ekle…" onChange={(id) => id && addIng(id)} /></div>
      {rows.length ? (
        <div className="space-y-2">
          {rows.map((r) => {
            const ing = byId.get(r.ingredientId)!;
            return (
              <div key={r.key} className="rounded-xl bg-white p-3 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-medium">{ing.name}</p><p className="text-xs text-slate-500">Paket: {fmtStock(ing.packageSize, ing.unit)} · {fmtStock(r.packs * ing.packageSize, ing.unit)}</p></div>
                  <button className="p-1 text-slate-400 hover:text-rose-600" onClick={() => setDraft((d) => ({ ...d, rows: d.rows.filter((x) => x.key !== r.key) }))}><Trash2 className="h-4 w-4" /></button>
                </div>
                <div className="mt-2 grid grid-cols-[auto_1fr_auto_1fr] items-center gap-2">
                  <button className="flex h-11 w-11 items-center justify-center rounded-lg ring-1 ring-slate-200 dark:ring-slate-700" onClick={() => upd(r.key, { packs: Math.max(0, r.packs - 1) })}><Minus className="h-4 w-4" /></button>
                  <NumInput keepEnabled digits={2} value={r.packs} onChange={(v) => upd(r.key, { packs: v ?? 0 })} className="h-11 text-center text-lg" />
                  <button className="flex h-11 w-11 items-center justify-center rounded-lg ring-1 ring-slate-200 dark:ring-slate-700" onClick={() => upd(r.key, { packs: r.packs + 1 })}><Plus className="h-4 w-4" /></button>
                  <NumInput keepEnabled allowEmpty value={r.price} suffix="₺/pk" onChange={(v) => upd(r.key, { price: v })} className="h-11" />
                </div>
              </div>
            );
          })}
          <p className="text-right text-sm text-slate-500">Toplam: <b>{money(rows.reduce((a, r) => a + r.packs * (r.price ?? 0), 0))}</b> (KDV hariç)</p>
        </div>
      ) : <EmptyState title="Henüz kalem yok">Ürünün barkodunu okutun; her okutma 1 paket ekler.</EmptyState>}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 p-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-xl gap-2">
          <Button keepEnabled className="h-12 flex-1" icon={<ScanLine className="h-5 w-5" />} onClick={() => setScan(true)}>Barkod okut</Button>
          <Button variant="primary" className="h-12 flex-1" icon={<PackagePlus className="h-5 w-5" />} disabled={!rows.length || busy} onClick={submit}>{rows.length} kalemi kaydet</Button>
        </div>
      </div>
      <BarcodeScanner open={scan} onClose={() => setScan(false)} onCode={onCode} keepOpen title="Okuttukça eklenir" />
      {unknown && <UnknownBarcode code={unknown} onClose={() => setUnknown(null)} onPicked={(id) => { addIng(id); setUnknown(null); }} />}
      {dialog}
    </div>
  );
}

/** Tanımsız barkod: hammaddeyi seç, barkod ona eklensin (Kaydet ile onaylanır) */
function UnknownBarcode({ code, onClose, onPicked }: { code: string; onClose: () => void; onPicked: (id: string) => void }) {
  const ingredients = useStore((s) => s.ingredients);
  const toast = useToast();
  const [id, setId] = useState('');
  return (
    <Modal open onClose={onClose} title="Tanımsız barkod" size="sm" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!id} onClick={() => {
        const ing = ingredients.find((i) => i.id === id)!;
        useStore.getState().updateIngredient(id, { barcodes: [...(ing.barcodes ?? []), code] });
        toast(`Barkod ${ing.name} hammaddesine eklendi (Kaydet ile onaylanır)`);
        onPicked(id);
      }}>Eşleştir ve ekle</Button>
    </>}>
      <p className="mb-3 text-sm"><b className="font-mono">{code}</b> hiçbir hammaddede kayıtlı değil. Hangi hammadde?</p>
      <IngredientPicker value={id} ingredients={ingredients} onChange={setId} autoFocus />
    </Modal>
  );
}
