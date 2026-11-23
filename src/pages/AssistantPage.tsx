import { useEffect, useRef, useState } from 'react';
import { Bot, FileText, Loader2, Send, ShieldCheck, Sparkles, Trash2, User } from 'lucide-react';
import { clsx } from 'clsx';
import { useStore } from '../store';
import { api } from '../lib/api';
import { useCan } from '../lib/auth';
import { useCurrentBranch } from '../lib/branch';
import { fmtDate } from '../lib/format';
import { Markdown } from '../components/Markdown';
import { Badge, Button, Card, EmptyState, PageHeader, Tabs, Textarea, Toggle, useToast } from '../components/ui';

interface Msg { role: 'user' | 'assistant'; content: string; tools?: string[] }

const SUGGESTIONS = [
  'Geçen ay neden food cost arttı?',
  'Bu ay en çok kayıp hangi üründe ve hammaddede?',
  'Pizzalara %8 zam yaparsam aylık kâr ne olur?',
  'Menü mühendisliğine göre hangi ürünleri çıkarmalı, hangilerine zam yapmalıyım?',
  'Son 3 ayda en çok zamlanan hammaddeler hangileri, hangi ürünleri etkiliyor?',
  'Food cost hedefini aşan ürünler hangileri?',
];
const TOOL_LABEL: Record<string, string> = {
  context: 'tarih', menu_items: 'menü', sales_summary: 'satışlar', food_cost_change: 'food cost karşılaştırma', ingredient_price_changes: 'hammadde zamları',
  stock_losses: 'fire ve kayıp', simulate_price_change: 'fiyat senaryosu', menu_engineering: 'menü mühendisliği', low_stock: 'stok',
};
const KEY = 'costapp.assistant.chat';

/** Yapay zeka asistanı: uygulama verisi üzerinde soru-cevap, senaryo, haftalık içgörü raporu */
export default function AssistantPage() {
  const [tab, setTab] = useState<'chat' | 'reports' | 'privacy'>('chat');
  const [cfg, setCfg] = useState<{ enabled: boolean } | null>(null);
  const canSettings = useCan('settings');
  useEffect(() => { api.assistantConfig().then(setCfg).catch(() => setCfg({ enabled: false })); }, []);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Asistan" subtitle="Uygulamadaki gerçek rakamlarla sorularınızı yanıtlar, senaryo hesaplar ve kaynak ekranlara bağlantı verir. Veriyi değiştiremez."
        actions={<Tabs value={tab} onChange={setTab} items={[{ value: 'chat', label: 'Soru-cevap' }, { value: 'reports', label: 'Haftalık rapor' }, ...(canSettings ? [{ value: 'privacy' as const, label: 'Veri gizliliği' }] : [])]} />} />
      {cfg && !cfg.enabled && (
        <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900">
          Asistan için sunucuda yapay zeka anahtarı gerekli (.env içinde ANTHROPIC_API_KEY) ve hesapta kredi olmalı. Kurulum: deploy/README.md → "Fatura okuma".
        </p>
      )}
      {tab === 'chat' && <Chat enabled={!!cfg?.enabled} />}
      {tab === 'reports' && <Reports enabled={!!cfg?.enabled} />}
      {tab === 'privacy' && <Privacy />}
    </div>
  );
}

function Chat({ enabled }: { enabled: boolean }) {
  const toast = useToast();
  const branch = useCurrentBranch();
  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]'); } catch { return []; } });
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-30))); } catch { /* yok */ } end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs]);

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', content: t }];
    setMsgs(next); setQ(''); setBusy(true);
    try {
      const r = await api.assistantAsk(next.map(({ role, content }) => ({ role, content })));
      setMsgs([...next, { role: 'assistant', content: r.answer, tools: [...new Set(r.tools.map((x) => x.name))] }]);
    } catch (e) {
      toast((e as Error).message, 'err');
      setMsgs(next.slice(0, -1)); setQ(t);
    } finally { setBusy(false); }
  };

  return (
    <div>
      <Card padded={false}>
        <div className="max-h-[calc(100vh-330px)] min-h-[300px] space-y-4 overflow-y-auto p-4">
          {!msgs.length && (
            <div className="py-6 text-center">
              <Sparkles className="mx-auto mb-2 h-8 w-8 text-brand-500" />
              <p className="mb-4 text-sm text-slate-500">Örnek sorular{branch ? ` · ${branch.name} şubesi` : ''}</p>
              <div className="mx-auto grid max-w-2xl gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} disabled={!enabled || busy} onClick={() => void send(s)}
                    className="rounded-lg px-3 py-2 text-left text-sm ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50 dark:ring-slate-700 dark:hover:bg-slate-800">{s}</button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, k) => (
            <div key={k} className={clsx('flex gap-3', m.role === 'user' && 'flex-row-reverse')}>
              <span className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', m.role === 'user' ? 'bg-slate-200 dark:bg-slate-700' : 'bg-brand-600 text-white')}>
                {m.role === 'user' ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
              </span>
              <div className={clsx('max-w-[85%] rounded-2xl px-4 py-2.5 text-sm', m.role === 'user' ? 'bg-brand-50 dark:bg-brand-950/40' : 'bg-slate-50 dark:bg-slate-800/60')}>
                {m.role === 'user' ? <p className="whitespace-pre-wrap">{m.content}</p> : <Markdown text={m.content} />}
                {m.tools && m.tools.length > 0 && <p className="mt-2 flex flex-wrap gap-1 text-[11px] text-slate-500">Kaynak: {m.tools.map((t) => <Badge key={t}>{TOOL_LABEL[t] ?? t}</Badge>)}</p>}
              </div>
            </div>
          ))}
          {busy && <p className="flex items-center gap-2 pl-11 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Veriler inceleniyor…</p>}
          <div ref={end} />
        </div>
        <form className="flex items-end gap-2 border-t border-slate-100 p-3 dark:border-slate-800" onSubmit={(e) => { e.preventDefault(); void send(q); }}>
          <Textarea keepEnabled rows={2} value={q} onChange={(e) => setQ(e.target.value)} disabled={!enabled || busy} placeholder="Sorunuzu yazın… (Enter gönderir, Shift+Enter yeni satır)" className="min-h-[44px] flex-1"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(q); } }} />
          <Button keepEnabled type="submit" variant="primary" icon={<Send className="h-4 w-4" />} disabled={!enabled || busy || !q.trim()}>Sor</Button>
          {msgs.length > 0 && <Button keepEnabled type="button" icon={<Trash2 className="h-4 w-4" />} title="Sohbeti temizle" onClick={() => setMsgs([])} />}
        </form>
      </Card>
      <p className="mt-2 text-xs text-slate-500">Yanıtlar yapay zeka tarafından seçili şubenin verisiyle hazırlanır; önemli kararlardan önce bağlantıdaki ekrandan kontrol edin. Her soru kayıt altına alınır.</p>
    </div>
  );
}

function Reports({ enabled }: { enabled: boolean }) {
  const toast = useToast();
  const canSettings = useCan('settings');
  const [list, setList] = useState<{ id: number; at: string | null; text: string; createdBy: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.assistantReports().then(setList).catch((e) => { toast((e as Error).message, 'err'); setList([]); });
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm text-slate-500">Geçen haftanın özeti, dikkat edilmesi gerekenler ve fırsatlar. "Veri gizliliği" sekmesinden her pazartesi otomatik hazırlanması açılabilir.</p>
        {canSettings && <Button variant="primary" icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} disabled={!enabled || busy}
          onClick={async () => { setBusy(true); try { await api.assistantNewReport(); toast('Rapor hazırlandı'); await load(); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); } }}>
          {busy ? 'Hazırlanıyor (1–2 dk)…' : 'Şimdi hazırla'}</Button>}
      </div>
      {list === null ? <p className="text-sm text-slate-500">Yükleniyor…</p> : list.length ? list.map((r, k) => (
        <Card key={r.id} title={<button className="text-left" onClick={() => setOpen(open === r.id ? null : r.id)}>{r.at ? fmtDate(r.at.slice(0, 10)) : ''} raporu <span className="text-xs font-normal text-slate-500">· {r.createdBy}</span></button>}>
          {(open === r.id || (open === null && k === 0)) ? <div className="text-sm"><Markdown text={r.text} /></div> : <p className="line-clamp-2 text-sm text-slate-500">{r.text.replace(/[#*]/g, '')}</p>}
        </Card>
      )) : <EmptyState title="Henüz rapor yok" />}
    </div>
  );
}

function Privacy() {
  const settings = useStore((s) => s.settings);
  const p = { sales: true, prices: true, stock: true, weeklyReport: false, ...(settings.assistant ?? {}) };
  const set = (patch: Partial<typeof p>) => useStore.getState().updateSettings({ assistant: { ...p, ...patch } });
  return (
    <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Modele gönderilecek veri</span>}>
      <p className="mb-4 text-sm text-slate-500">
        Asistan soruyu yanıtlarken yalnızca gereken özet rakamları (ör. ürün bazında ciro, maliyet) Anthropic'e (Claude) gönderir; kişisel veri, kullanıcı ve tedarikçi iletişim bilgisi gönderilmez.
        Kapattığınız veri türünü asistan hiç göremez ve o tür sorularda bunu belirtir.
      </p>
      <div className="space-y-3">
        <Toggle checked={p.sales} onChange={(v) => set({ sales: v })} label="Satış verisi (ciro, adet, satış maliyeti)" />
        <Toggle checked={p.prices} onChange={(v) => set({ prices: v })} label="Fiyat ve maliyet verisi (menü fiyatları, reçete maliyetleri, hammadde fiyatları)" />
        <Toggle checked={p.stock} onChange={(v) => set({ stock: v })} label="Stok verisi (fire, sayım kaybı, düşük stok)" />
        <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <Toggle checked={p.weeklyReport} onChange={(v) => set({ weeklyReport: v })} label="Her pazartesi haftalık içgörü raporu hazırla (bildirim olarak gelir)" />
        </div>
      </div>
      <p className="mt-4 text-xs text-slate-500">Değişiklikler alttaki <b>Kaydet</b> ile onaylanır.</p>
    </Card>
  );
}
