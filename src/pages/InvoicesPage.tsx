import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, FileText, Loader2, Paperclip, Plus, RotateCcw, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { api } from '../lib/api';
import { useCan } from '../lib/auth';
import { fmtStock } from '../lib/stock';
import { fmtDate, money, today } from '../lib/format';
import { posKey } from '../lib/pos';
import {
  guessFactor, lineKey, netUnitPrice, parseUbl, suggestLine, totalsMatch, type InvoiceLine, type InvoiceMapping, type ParsedInvoice,
} from '../lib/invoice';
import { IngredientPicker } from '../components/IngredientPicker';
import { FIELD_LABEL, guessField, parsePdfInvoice, templateFrom, templateKey, type Field as PdfField, type PdfPage, type PdfParseResult, type PdfTemplate } from '../lib/pdfInvoice';
import {
  Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, NumInput, PageHeader, ReadOnly, Select, tableCls, useConfirm, useToast,
} from '../components/ui';
import type { InvoiceRecord } from '../types';

type Source = 'xml' | 'pdf' | 'ai' | 'manual';
interface Row extends InvoiceLine {
  key: string;
  ingredientId: string | null;
  factor: number | null;
  ignored: boolean;
  updatePrice: boolean;
  hint: 'barcode' | 'memory' | 'supplier' | 'name' | null;
}
interface Draft {
  source: Source;
  file: { name: string; mimeType: string; data: string; url: string } | null;
  invoiceNo: string;
  date: string;
  supplierId: string;
  supplierName: string;
  subtotal: number | null;
  total: number | null;
  warnings: string[];
  rows: Row[];
}

const HINT: Record<NonNullable<Row['hint']>, string> = { barcode: 'barkodla eşleşti', memory: 'hatırlandı', supplier: 'tedarikçi listesinden', name: 'öneri' };
let seq = 0;

/** Dosyayı base64'e çevirir; büyük fotoğrafları 2000 px JPEG'e küçültür (okuma için yeterli, arşivde az yer) */
async function readFile(f: File): Promise<{ name: string; mimeType: string; data: string }> {
  const toB64 = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = rej; r.readAsDataURL(b); });
  if (f.type.startsWith('image/') && f.type !== 'image/gif') {
    const img = await createImageBitmap(f);
    const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
    if (scale < 1 || f.size > 3_000_000) {
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.85));
      return { name: f.name.replace(/\.\w+$/, '') + '.jpg', mimeType: 'image/jpeg', data: await toB64(blob) };
    }
  }
  return { name: f.name, mimeType: f.type || (/\.xml$/i.test(f.name) ? 'application/xml' : 'application/octet-stream'), data: await toB64(f) };
}

export default function InvoicesPage() {
  const data = useStore();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const canEdit = useCan('stock');
  const [ai, setAi] = useState<boolean | null>(null);
  const [mem, setMem] = useState<Map<string, InvoiceMapping>>(new Map());
  const [list, setList] = useState<InvoiceRecord[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [dup, setDup] = useState<{ date: string; createdBy: string } | null>(null);
  const [drag, setDrag] = useState(false);
  // PDF (yapay zekasız): tedarikçiye özel sütun şablonları ve son okunan PDF (yeniden eşleştirme için)
  const [templates, setTemplates] = useState<Map<string, PdfTemplate>>(new Map());
  const [pdf, setPdf] = useState<{ pages: PdfPage[]; qr: string | null; result: PdfParseResult } | null>(null);
  const [mapOpen, setMapOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [c, l] = await Promise.all([api.invoiceConfig(), api.invoices()]);
      setAi(c.ai); setMem(new Map(c.mappings.map((m) => [m.key, m]))); setList(l);
      setTemplates(new Map((c.pdfTemplates ?? []).map((t) => [t.key, t])));
    } catch (e) { toast((e as Error).message, 'err'); setList([]); }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const ingOf = useCallback((id: string | null) => (id ? data.ingredients.find((i) => i.id === id) : undefined), [data.ingredients]);

  const toRow = useCallback((l: InvoiceLine): Row => {
    const s = suggestLine(l.name, mem, data.supplierItems, data.ingredients, l.barcode);
    const ing = s.ingredientId ? data.ingredients.find((i) => i.id === s.ingredientId) : undefined;
    return { ...l, key: `r${++seq}`, ingredientId: s.ingredientId, ignored: s.ignored, hint: s.source, factor: s.factor ?? (ing ? guessFactor(l.unit, ing) : null), updatePrice: true };
  }, [mem, data.supplierItems, data.ingredients]);

  const supplierFor = (name: string | null) => {
    if (!name) return '';
    const k = posKey(name);
    return data.suppliers.find((s) => { const sk = posKey(s.name); return sk && (k.includes(sk) || sk.includes(k.split(' ')[0])); })?.id ?? '';
  };

  const start = (p: ParsedInvoice, source: Source, file: Draft['file']) => {
    setDup(null);
    setDraft({
      source, file, invoiceNo: p.invoiceNo ?? '', date: p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : today(),
      supplierId: supplierFor(p.supplierName), supplierName: p.supplierName ?? '', subtotal: p.subtotal, total: p.total,
      warnings: p.warnings ?? [], rows: p.lines.filter((l) => l.name?.trim()).map(toRow),
    });
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast('Dosya çok büyük (en çok 20 MB)', 'err'); return; }
    try {
      const isXml = /xml/.test(f.type) || /\.xml$/i.test(f.name);
      if (isXml) {
        const text = await f.text();
        const p = parseUbl(text);
        const file = await readFile(f);
        start(p, 'xml', { ...file, mimeType: 'application/xml', url: '' });
        return;
      }
      if (!/^(application\/pdf|image\/(jpeg|png|webp|gif))$/.test(f.type)) { toast('Desteklenen dosyalar: e-Fatura XML, PDF, JPG, PNG', 'err'); return; }
      // PDF: önce ücretsiz okuyucu (tarayıcıda, yapay zekasız)
      if (f.type === 'application/pdf') {
        setBusy('pdf');
        const file = await readFile(f);
        const { extractPdf } = await import('../lib/pdfExtract');
        const { pages, qr } = await extractPdf(await f.arrayBuffer());
        let result = parsePdfInvoice(pages, { qr });
        const tpl = templates.get(templateKey(result.invoice));
        if (tpl) {
          const r2 = parsePdfInvoice(pages, { qr, template: tpl });
          if (r2.headerFound) result = r2;
        }
        setPdf({ pages, qr, result });
        start(result.invoice, 'pdf', { ...file, url: URL.createObjectURL(f) });
        if (result.noText) toast(ai ? 'PDF taranmış görünüyor (içinde metin yok). "Yapay zeka ile oku" ile deneyin veya elle girin.' : 'PDF taranmış görünüyor (içinde metin yok). Satırları elle girin.', 'err');
        else if (!result.headerFound) { toast('Kalem tablosu tanınmadı; sütunları bir kez eşleştirin', 'err'); setMapOpen(true); }
        else toast(`PDF okundu: ${result.invoice.lines.length} satır${tpl ? ' (kayıtlı sütun eşleştirmesiyle)' : ''}`);
        return;
      }
      if (!ai) { toast('Fotoğraf okuma yapay zeka gerektirir (anahtar tanımlı değil). PDF veya e-Fatura XML yükleyin ya da elle girin.', 'err'); return; }
      setBusy('read');
      const file = await readFile(f);
      const p = await api.extractInvoice({ mimeType: file.mimeType, data: file.data });
      const url = URL.createObjectURL(await (await fetch(`data:${file.mimeType};base64,${file.data}`)).blob());
      start(p, 'ai', { ...file, url });
      toast(`Fatura okundu: ${p.lines.length} satır`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally { setBusy(''); }
  };

  /** Taslaktaki PDF'i yapay zeka ile yeniden okur (isteğe bağlı) */
  const readWithAi = async () => {
    if (!draft?.file) return;
    setBusy('read');
    try {
      const p = await api.extractInvoice({ mimeType: draft.file.mimeType, data: draft.file.data });
      start(p, 'ai', draft.file);
      toast(`Yapay zeka ile okundu: ${p.lines.length} satır`);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };
  /** Eşleştirme kaydedilince PDF yeniden çözülür; taslağın başlık bilgileri korunur */
  const applyTemplate = async (tpl: PdfTemplate) => {
    if (!pdf || !draft) return;
    try {
      const saved = await api.savePdfTemplate(tpl);
      setTemplates((m) => new Map(m).set(saved.key, saved));
      const r = parsePdfInvoice(pdf.pages, { qr: pdf.qr, template: saved });
      setPdf({ ...pdf, result: r });
      setDraft({ ...draft, rows: r.invoice.lines.filter((l) => l.name?.trim()).map(toRow), warnings: r.invoice.warnings, subtotal: draft.subtotal ?? r.invoice.subtotal, total: draft.total ?? r.invoice.total });
      setMapOpen(false);
      if (r.invoice.lines.length) toast(`${r.invoice.lines.length} satır okundu; bu tedarikçinin sonraki faturaları otomatik okunacak`);
      else toast('Bu eşleştirmeyle satır bulunamadı', 'err');
    } catch (e) { toast((e as Error).message, 'err'); }
  };

  // aynı fatura daha önce işlendi mi
  const supName = draft ? (data.suppliers.find((s) => s.id === draft.supplierId)?.name ?? draft.supplierName) : '';
  useEffect(() => {
    if (!draft?.invoiceNo) { setDup(null); return; }
    let live = true;
    const t = setTimeout(() => { api.findInvoice(draft.invoiceNo, supName).then((r) => live && setDup(r)).catch(() => undefined); }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [draft?.invoiceNo, supName]); // eslint-disable-line react-hooks/exhaustive-deps

  const up = (key: string, p: Partial<Row>) => setDraft((d) => d && { ...d, rows: d.rows.map((r) => (r.key === key ? { ...r, ...p } : r)) });
  const calc = (r: Row) => {
    const ing = ingOf(r.ingredientId);
    const net = netUnitPrice(r);
    const baseQty = r.factor ? r.quantity * r.factor : 0;
    const baseUnitPrice = net !== null && r.factor ? net / r.factor : null;
    const newPack = ing && baseUnitPrice !== null ? baseUnitPrice * (ing.packageSize || 1) : null;
    const change = ing && newPack !== null && ing.packagePrice > 0 ? ((newPack - ing.packagePrice) / ing.packagePrice) * 100 : null;
    return { ing, net, baseQty, baseUnitPrice, newPack, change };
  };
  const ready = draft?.rows.filter((r) => !r.ignored && r.ingredientId && r.factor && r.quantity > 0) ?? [];
  const pending = draft?.rows.filter((r) => !r.ignored && !(r.ingredientId && r.factor && r.quantity > 0)) ?? [];
  const tm = draft ? totalsMatch({ lines: draft.rows, subtotal: draft.subtotal }) : null;
  const priceUpdates = ready.filter((r) => { const c = calc(r); return r.updatePrice && c.newPack !== null && c.change !== null && Math.abs(c.change) >= 0.05; });

  const save = async () => {
    if (!draft || !ready.length) return;
    const ok = await confirm(<div className="space-y-2">
      <p><b>{draft.invoiceNo || 'Numarasız fatura'}</b> · {supName || 'tedarikçi yok'} · {fmtDate(draft.date)}</p>
      <ul className="list-disc pl-5">
        <li>{ready.length} kalem stoğa girecek</li>
        {priceUpdates.length > 0 && <li>{priceUpdates.length} hammaddenin paket fiyatı güncellenecek (alttaki Kaydet ile onaylanır)</li>}
        {pending.length > 0 && <li className="text-amber-700 dark:text-amber-400">{pending.length} satır eşleşmediği için atlanacak</li>}
        {dup && <li className="text-rose-700 dark:text-rose-400">Bu fatura {fmtDate(dup.date)} tarihinde işlenmiş; yine de kaydedilecek</li>}
      </ul>
    </div>, { title: 'Faturayı işle', okLabel: 'Stoğa ekle', tone: dup ? 'danger' : 'primary' });
    if (!ok) return;
    setBusy('save');
    try {
      const mappings: InvoiceMapping[] = draft.rows.map((r) => ({ key: lineKey(r.name), name: r.name, ingredientId: r.ignored ? null : r.ingredientId, factor: r.ignored ? null : r.factor, ignored: r.ignored }))
        .filter((m) => m.ignored || (m.ingredientId && m.factor));
      const r = await api.saveInvoice({
        invoiceNo: draft.invoiceNo.trim() || null, date: draft.date, supplierId: draft.supplierId || null, supplierName: supName,
        subtotal: draft.subtotal, total: draft.total, source: draft.source, force: !!dup,
        file: draft.file ? { name: draft.file.name, mimeType: draft.file.mimeType, data: draft.file.data } : null,
        lines: draft.rows.map((x) => {
          const c = calc(x);
          const use = !x.ignored && x.ingredientId && x.factor && x.quantity > 0;
          return {
            name: x.name, quantity: x.quantity, unit: x.unit, ingredientId: use ? x.ingredientId : null, factor: x.factor,
            baseQty: use ? Math.round(c.baseQty * 1e6) / 1e6 : 0, packagePrice: c.newPack === null ? null : Math.round(c.newPack * 100) / 100,
            lineTotal: x.lineTotal, vatPct: x.vatPct,
          };
        }),
        mappings,
      });
      const st = useStore.getState();
      // satırdaki barkod hammaddeye öğretilir: sonraki faturalarda ve kamerayla okutmada doğrudan eşleşir
      let taught = 0;
      for (const x of draft.rows) {
        if (x.ignored || !x.ingredientId || !x.barcode) continue;
        const ing = st.ingredients.find((i) => i.id === x.ingredientId);
        if (!ing || ing.barcodes?.includes(x.barcode) || st.ingredients.some((i) => i.barcodes?.includes(x.barcode!))) continue;
        st.updateIngredient(ing.id, { barcodes: [...(ing.barcodes ?? []), x.barcode] });
        taught++;
      }
      for (const x of priceUpdates) { const c = calc(x); st.setIngredientPrice(x.ingredientId!, Math.round(c.newPack! * 100) / 100, `Fatura ${draft.invoiceNo}${supName ? ` · ${supName}` : ''}`.trim(), draft.date); }
      toast(`Fatura işlendi: ${r.movements} kalem stoğa girdi${priceUpdates.length ? `; ${priceUpdates.length} fiyat değişikliği Kaydet ile onaylanacak` : ''}${taught ? `; ${taught} barkod hammaddeye eklenecek (Kaydet)` : ''}`);
      if (draft.file?.url) URL.revokeObjectURL(draft.file.url);
      setDraft(null);
      await load();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };

  return (
    <div>
      <PageHeader title="Faturalar" subtitle="Alış faturasını yükleyin: e-Fatura XML ve PDF ücretsiz okunur; fotoğraf ve taranmış PDF isteğe bağlı yapay zeka ile. Satırlar hammaddelerle eşleştirilir (hatırlanır), onaylayınca stoğa girer ve fiyatlar güncellenir; fatura dosyası arşivlenir." />
      <ReadOnly when={!canEdit}>
        {!draft ? (
          <Card className="mb-4">
            <label onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); void onFile(e.dataTransfer.files[0]); }}
              className={clsx('flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 text-center',
                drag ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/30' : 'border-slate-200 hover:border-brand-400 dark:border-slate-700', (!canEdit || busy) && 'pointer-events-none opacity-60')}>
              {busy ? <Loader2 className="h-8 w-8 animate-spin text-brand-600" /> : <Upload className="h-8 w-8 text-brand-600" />}
              <span className="text-base font-semibold">{busy === 'read' ? 'Yapay zeka faturayı okuyor… (10-60 sn)' : busy === 'pdf' ? 'PDF okunuyor…' : 'Faturayı sürükleyip bırakın veya seçin'}</span>
              <span className="max-w-xl text-sm text-slate-500">
                e-Fatura / e-Arşiv <b>XML</b> ve bilgisayarda üretilmiş <b>PDF</b> faturalar ücretsiz okunur (PDF tarayıcıda okunur, hiçbir yere gönderilmez).{' '}
                {ai === null ? '' : ai ? <>Fotoğraf ve taranmış PDF yapay zeka ile okunur <Sparkles className="inline h-3.5 w-3.5 text-brand-600" />.</>
                  : <span className="text-amber-700 dark:text-amber-400">Fotoğraf ve taranmış PDF için yapay zeka anahtarı gerekir; bunları elle girebilirsiniz.</span>}
              </span>
              <input type="file" className="hidden" accept=".xml,application/xml,text/xml,application/pdf,image/jpeg,image/png,image/webp" disabled={!canEdit || !!busy}
                onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            <div className="mt-3 text-center">
              <Button size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => start({ invoiceNo: null, date: today(), supplierName: null, supplierTaxId: null, currency: 'TRY', lines: [], subtotal: null, vatTotal: null, total: null, warnings: [] }, 'manual', null)}>
                Dosyasız, elle fatura gir
              </Button>
            </div>
          </Card>
        ) : (
          <Card className="mb-4" padded={false}
            title={<span className="flex items-center gap-2"><FileText className="h-4 w-4" />Fatura önizleme
              <Badge tone={draft.source === 'xml' || draft.source === 'pdf' ? 'green' : draft.source === 'ai' ? 'blue' : 'slate'}>{draft.source === 'xml' ? 'e-Fatura XML' : draft.source === 'pdf' ? 'PDF (ücretsiz okuma)' : draft.source === 'ai' ? 'Yapay zeka ile okundu' : 'Elle'}</Badge></span>}
            actions={<>
              {draft.source === 'pdf' && pdf && !pdf.result.noText && <Button size="sm" variant="ghost" onClick={() => setMapOpen(true)}>Sütunları eşleştir</Button>}
              {draft.source === 'pdf' && ai && <Button size="sm" variant="ghost" icon={busy === 'read' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} disabled={!!busy} onClick={readWithAi}>Yapay zeka ile oku</Button>}
              {draft.file?.url && <a href={draft.file.url} target="_blank" rel="noreferrer noopener" className="text-sm text-brand-700 hover:underline">Dosyayı aç</a>}
              <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => { if (draft.file?.url) URL.revokeObjectURL(draft.file.url); setDraft(null); }}>Vazgeç</Button>
            </>}>
            <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
              <Field label="Fatura no"><Input value={draft.invoiceNo} onChange={(e) => setDraft({ ...draft, invoiceNo: e.target.value })} /></Field>
              <Field label="Tarih"><Input type="date" value={draft.date} max={today()} onChange={(e) => setDraft({ ...draft, date: e.target.value || today() })} /></Field>
              <Field label="Tedarikçi" hint={draft.supplierName && !draft.supplierId ? `Faturada: ${draft.supplierName}` : undefined}>
                <Select value={draft.supplierId} onChange={(e) => setDraft({ ...draft, supplierId: e.target.value })}>
                  <option value="">{draft.supplierName ? `— ${draft.supplierName} (listede yok) —` : '— seçin —'}</option>
                  {data.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </Field>
              <Field label="KDV hariç toplam"><NumInput value={draft.subtotal} allowEmpty suffix="₺" onChange={(v) => setDraft({ ...draft, subtotal: v })} /></Field>
              <Field label="Genel toplam"><NumInput value={draft.total} allowEmpty suffix="₺" onChange={(v) => setDraft({ ...draft, total: v })} /></Field>
            </div>
            {(dup || draft.warnings.length > 0 || (tm && !tm.ok)) && (
              <div className="mx-4 mb-3 space-y-1 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900">
                {dup && <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" />Bu fatura daha önce işlenmiş ({fmtDate(dup.date)}, {dup.createdBy}). Tekrar kaydederseniz stok iki kez artar.</p>}
                {tm && !tm.ok && <p>Satırların toplamı {money(tm.sum)}, faturadaki KDV hariç toplam {money(draft.subtotal)} — fark {money(tm.diff)}. Okunan satırları kontrol edin.</p>}
                {draft.warnings.map((w, i) => <p key={i}>• {w}</p>)}
              </div>
            )}
            <div className="overflow-x-auto">
              <table className={clsx(tableCls, 'min-w-[1180px]')}>
                <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">Faturadaki ürün</th><th className="w-24 px-3 py-2">Miktar</th><th className="w-20 px-3 py-2">Birim</th>
                  <th className="w-32 px-3 py-2">Tutar (KDV hariç)</th><th className="w-64 px-3 py-2">Hammadde</th><th className="w-36 px-3 py-2">1 birim =</th>
                  <th className="px-3 py-2 text-right">Stoğa</th><th className="px-3 py-2 text-right">Yeni paket fiyatı</th><th></th>
                </tr></thead>
                <tbody>
                  {draft.rows.map((r) => {
                    const c = calc(r);
                    const base = c.ing?.unit ?? '';
                    return (
                      <tr key={r.key} className={clsx(r.ignored && 'text-slate-400')}>
                        <td className="min-w-[180px]">
                          <Input value={r.name} onChange={(e) => up(r.key, { name: e.target.value })} className="h-8" />
                          {r.hint && !r.ignored && <span className="text-[11px] text-slate-400">{HINT[r.hint]}</span>}
                        </td>
                        <td><NumInput value={r.quantity} digits={3} onChange={(v) => up(r.key, { quantity: v ?? 0 })} /></td>
                        <td><Input value={r.unit ?? ''} onChange={(e) => { const unit = e.target.value || null; up(r.key, { unit, factor: c.ing ? guessFactor(unit, c.ing) ?? r.factor : r.factor }); }} className="h-8" /></td>
                        <td>
                          <NumInput value={r.lineTotal} allowEmpty suffix="₺" onChange={(v) => up(r.key, { lineTotal: v })} />
                          <span className="text-[11px] text-slate-400">{c.net !== null ? `${money(c.net)} / ${r.unit ?? 'birim'}` : 'tutar yok'}{r.vatPct !== null ? ` · KDV %${r.vatPct}` : ''}</span>
                        </td>
                        <td>
                          {r.ignored ? <span className="text-xs">Yok sayılıyor (stoğa girmez)</span> : (
                            <IngredientPicker value={r.ingredientId ?? ''} ingredients={data.ingredients}
                              onChange={(id) => { const ing = data.ingredients.find((i) => i.id === id); up(r.key, { ingredientId: id || null, hint: null, factor: ing ? guessFactor(r.unit, ing) : null }); }} />
                          )}
                        </td>
                        <td>
                          {!r.ignored && c.ing && (
                            <div className="flex items-center gap-1.5">
                              <NumInput value={r.factor} allowEmpty digits={3} className={clsx('w-24', !r.factor && 'ring-amber-400')} onChange={(v) => up(r.key, { factor: v && v > 0 ? v : null })} />
                              <span className="text-xs text-slate-500">{base}</span>
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-right tabular-nums">{!r.ignored && c.ing && r.factor ? fmtStock(c.baseQty, base) : '—'}</td>
                        <td className="whitespace-nowrap text-right">
                          {!r.ignored && c.ing && c.newPack !== null ? (
                            <label className="inline-flex items-center gap-2">
                              <span className="tabular-nums">{money(c.newPack)}</span>
                              {c.change !== null && Math.abs(c.change) >= 0.05 && <Badge tone={c.change > 0 ? 'red' : 'green'}>{c.change > 0 ? '+' : ''}{c.change.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}%</Badge>}
                              {c.change !== null && Math.abs(c.change) >= 0.05 && <input type="checkbox" title="Hammadde fiyatına işle" checked={r.updatePrice} onChange={(e) => up(r.key, { updatePrice: e.target.checked })} />}
                            </label>
                          ) : '—'}
                          {!r.ignored && c.ing && <span className="block text-[11px] text-slate-400">şu an {money(c.ing.packagePrice)} / {fmtStock(c.ing.packageSize || 1, base)}</span>}
                          {!r.ignored && c.change !== null && Math.abs(c.change) > 50 && <span className="block text-[11px] font-medium text-amber-600">Fark çok büyük: "1 birim =" çarpanını kontrol edin (ör. koli içindeki adet)</span>}
                        </td>
                        <td className="whitespace-nowrap">
                          {r.ignored
                            ? <IconButton title="Geri al" onClick={() => up(r.key, { ignored: false })}><RotateCcw className="h-3.5 w-3.5" /></IconButton>
                            : <Button size="sm" variant="ghost" onClick={() => up(r.key, { ignored: true })}>Yok say</Button>}
                          <IconButton title="Satırı sil" className="hover:text-rose-600" onClick={() => setDraft({ ...draft, rows: draft.rows.filter((x) => x.key !== r.key) })}><Trash2 className="h-3.5 w-3.5" /></IconButton>
                        </td>
                      </tr>
                    );
                  })}
                  {!draft.rows.length && <tr><td colSpan={9} className="py-6 text-center text-sm text-slate-500">Satır yok — aşağıdan ekleyin.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 p-4 dark:border-slate-800">
              <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setDraft({ ...draft, rows: [...draft.rows, toRow({ name: '', quantity: 1, unit: 'ADET', unitPrice: null, discount: null, vatPct: null, lineTotal: null })] })}>Satır ekle</Button>
              <span className="ml-auto text-sm text-slate-500">
                <b className="text-slate-900 dark:text-white">{ready.length}</b> kalem stoğa girecek
                {pending.length > 0 && <> · <span className="text-amber-700 dark:text-amber-400">{pending.length} satırda hammadde veya birim çarpanı eksik</span></>}
                {priceUpdates.length > 0 && <> · {priceUpdates.length} fiyat güncellenecek</>}
              </span>
              <Button variant="primary" icon={busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} disabled={!ready.length || !!busy} onClick={save}>Onayla ve stoğa ekle</Button>
            </div>
          </Card>
        )}
      </ReadOnly>

      <InvoiceList list={list} canEdit={canEdit} onDeleted={load} confirm={confirm} />
      {mapOpen && pdf && draft && (
        <ColumnMapModal result={pdf.result} supplierName={(data.suppliers.find((x) => x.id === draft.supplierId)?.name ?? draft.supplierName) || pdf.result.invoice.supplierName || ''}
          onClose={() => setMapOpen(false)} onSave={applyTemplate} />
      )}
      {dialog}
    </div>
  );
}

function InvoiceList({ list, canEdit, onDeleted, confirm }: { list: InvoiceRecord[] | null; canEdit: boolean; onDeleted: () => Promise<void>; confirm: ReturnType<typeof useConfirm>['confirm'] }) {
  const toast = useToast();
  const currency = useStore((s) => s.settings.currency);
  const total = useMemo(() => (list ?? []).reduce((a, i) => a + (i.total ?? 0), 0), [list]);
  const remove = async (i: InvoiceRecord) => {
    if (!(await confirm(`${i.invoiceNo || 'Bu fatura'} silinsin mi? Bu faturayla stoğa giren ${i.movements} kalem geri alınır. Hammadde fiyatları değişmez.`, { tone: 'danger', okLabel: 'Sil' }))) return;
    try { const r = await api.deleteInvoice(i.id); toast(`Fatura silindi; ${r.movements} stok girişi geri alındı`); await onDeleted(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card padded={false} title="İşlenmiş faturalar" actions={list?.length ? <span className="text-xs text-slate-500">{list.length} fatura · {money(total, currency, 0)}</span> : undefined}>
      {!list ? <p className="p-6 text-center text-sm text-slate-500">Yükleniyor…</p> : list.length ? (<>
        {/* telefon: kart listesi */}
        <ul className="divide-y divide-slate-100 sm:hidden dark:divide-slate-800">
          {list.map((i) => (
            <li key={i.id} className="flex items-start gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate font-medium">{i.supplierName || '—'}</p>
                  <p className="shrink-0 font-semibold tabular-nums">{i.total !== null ? money(i.total, currency) : '—'}</p>
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-500">{fmtDate(i.date)} · {i.invoiceNo || 'numarasız'} · {i.movements} kalem</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone={i.source === 'xml' || i.source === 'pdf' ? 'green' : i.source === 'ai' ? 'blue' : 'slate'}>{i.source === 'xml' ? 'XML' : i.source === 'pdf' ? 'PDF' : i.source === 'ai' ? 'Yapay zeka' : 'Elle'}</Badge>
                  {i.size > 0 && <a href={`/api/invoices/${encodeURIComponent(i.id)}/file`} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-center gap-1 text-brand-700 hover:underline"><Paperclip className="h-3.5 w-3.5 shrink-0" /><span className="truncate">Dosyayı aç</span></a>}
                  <span className="text-slate-400">{i.createdBy}</span>
                </div>
              </div>
              {canEdit && <IconButton title="Sil (stok girişleri geri alınır)" className="shrink-0 hover:text-rose-600" onClick={() => void remove(i)}><Trash2 className="h-4 w-4" /></IconButton>}
            </li>
          ))}
        </ul>
        {/* tablet ve üstü: tablo (gerekirse yatay kaydırılır) */}
        <div className="hidden overflow-x-auto sm:block">
        <table className={clsx(tableCls, 'min-w-[860px]')}>
          <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">Tarih</th><th className="px-3 py-2">Fatura no</th><th className="px-3 py-2">Tedarikçi</th><th className="px-3 py-2 text-right">Toplam</th>
            <th className="px-3 py-2 text-right">Stok girişi</th><th className="px-3 py-2">Kaynak</th><th className="px-3 py-2">Dosya</th><th className="px-3 py-2">İşleyen</th><th></th>
          </tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td className="tabular-nums">{fmtDate(i.date)}</td>
                <td className="font-medium">{i.invoiceNo || '—'}</td>
                <td>{i.supplierName || '—'}</td>
                <td className="text-right tabular-nums">{i.total !== null ? money(i.total, currency) : '—'}</td>
                <td className="text-right tabular-nums">{i.movements} kalem</td>
                <td><Badge tone={i.source === 'xml' || i.source === 'pdf' ? 'green' : i.source === 'ai' ? 'blue' : 'slate'}>{i.source === 'xml' ? 'XML' : i.source === 'pdf' ? 'PDF' : i.source === 'ai' ? 'Yapay zeka' : 'Elle'}</Badge></td>
                <td className="max-w-[200px]">{i.size ? <a href={`/api/invoices/${encodeURIComponent(i.id)}/file`} target="_blank" rel="noreferrer noopener" title={i.fileName} className="inline-flex max-w-full items-center gap-1 text-brand-700 hover:underline"><Paperclip className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{i.fileName || 'dosya'}</span></a> : <span className="text-xs text-slate-400">yok</span>}</td>
                <td className="text-xs text-slate-500">{i.createdBy}</td>
                <td>{canEdit && <IconButton title="Sil (stok girişleri geri alınır)" className="hover:text-rose-600" onClick={() => void remove(i)}><Trash2 className="h-3.5 w-3.5" /></IconButton>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </>) : <EmptyState title="Henüz fatura işlenmedi">Yüklediğiniz faturalar dosyalarıyla birlikte burada arşivlenir.</EmptyState>}
    </Card>
  );
}

/**
 * PDF'te tanınmayan tablo başlığı için sütun eşleştirme: başlık satırı seçilir, her hücreye alan atanır.
 * Tedarikçinin vergi numarasına (yoksa adına) göre saklanır; sonraki faturaları otomatik okunur.
 */
function ColumnMapModal({ result, supplierName, onClose, onSave }: { result: PdfParseResult; supplierName: string; onClose: () => void; onSave: (t: PdfTemplate) => void }) {
  const [sel, setSel] = useState<number | null>(result.candidates[0]?.index ?? null);
  const line = sel === null ? null : result.lines[sel];
  const [fields, setFields] = useState<PdfField[]>(() => (line ? line.cells.map((c) => guessField(c.text) ?? 'ignore') : []));
  const pick = (index: number) => { setSel(index); setFields(result.lines[index].cells.map((c) => guessField(c.text) ?? 'ignore')); };
  const key = templateKey(result.invoice) || (supplierName ? templateKey({ supplierTaxId: null, supplierName }) : '');
  const f = new Set(fields);
  const valid = f.has('name') && (f.has('qty') || f.has('total')) && (f.has('price') || f.has('total'));
  const preview = sel === null ? [] : result.lines.slice(sel + 1, sel + 4).filter((l) => l.page === line?.page);
  return (
    <Modal open onClose={onClose} title="Sütunları eşleştir" size="xl" footer={<>
      <span className="mr-auto text-xs text-slate-500">{key ? <>Bu eşleştirme <b>{supplierName || result.invoice.supplierTaxId}</b> için saklanır.</> : 'Tedarikçi tanınmadı: önce tedarikçiyi seçin.'}</span>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!valid || !key || !line} onClick={() => onSave(templateFrom(result.lines, sel!, fields, key, supplierName))}>Kaydet ve oku</Button>
    </>}>
      <p className="mb-3 text-sm text-slate-500">1) Kalem tablosunun <b>başlık satırını</b> seçin. 2) Her başlığın ne olduğunu belirtin (en az ürün adı, miktar ve fiyat ya da tutar).</p>
      <div className="mb-4 max-h-48 space-y-1 overflow-y-auto">
        {result.candidates.map((c) => (
          <button key={c.index} onClick={() => pick(c.index)} className={clsx('block w-full truncate rounded-lg px-3 py-1.5 text-left text-xs ring-1', sel === c.index ? 'bg-brand-50 ring-brand-400 dark:bg-brand-950/40' : 'ring-slate-200 hover:bg-slate-50 dark:ring-slate-700 dark:hover:bg-slate-800')}>
            {c.cells.join('  |  ')}
          </button>
        ))}
        {!result.candidates.length && <p className="text-sm text-slate-500">Başlık olabilecek satır bulunamadı.</p>}
      </div>
      {line && (
        <div className="overflow-x-auto">
          <table className={tableCls}>
            <thead><tr>{line.cells.map((c, k) => <th key={k} className="min-w-[120px] px-2 py-1 text-left text-xs font-semibold">{c.text}</th>)}</tr></thead>
            <tbody>
              <tr>{line.cells.map((_, k) => (
                <td key={k} className="px-1"><Select className="h-8 text-xs" aria-label={`Sütun ${k + 1}`} value={fields[k] ?? 'ignore'} onChange={(e) => setFields((x) => { const n = [...x]; n[k] = e.target.value as PdfField; return n; })}>
                  {(Object.keys(FIELD_LABEL) as PdfField[]).map((fl) => <option key={fl} value={fl}>{FIELD_LABEL[fl]}</option>)}
                </Select></td>
              ))}</tr>
            </tbody>
          </table>
          {preview.length > 0 && <div className="mt-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            <p className="mb-1 font-medium">Altındaki satırlar:</p>
            {preview.map((l, k) => <p key={k} className="truncate font-mono">{l.cells.map((c) => c.text).join('  |  ')}</p>)}
          </div>}
        </div>
      )}
    </Modal>
  );
}
