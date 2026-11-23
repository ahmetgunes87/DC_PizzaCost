import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, Mail, Settings2 } from 'lucide-react';
import { clsx } from 'clsx';
import { api, type Notification, type NotifyPrefs } from '../lib/api';
import { Badge, Button, Field, Input, Modal, Select, Toggle, useToast } from './ui';

export const KIND_LABEL: Record<string, string> = { price: 'Hammadde zammı', foodcost: 'Food cost eşiği', stock: 'Düşük stok', variance: 'Sayım kaybı', budget: 'Bütçe sapması', insight: 'Haftalık içgörü' };
const KIND_TONE: Record<string, 'red' | 'amber' | 'blue' | 'slate'> = { price: 'amber', foodcost: 'red', stock: 'blue', variance: 'red', budget: 'amber', insight: 'blue' };

function ago(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'şimdi';
  if (m < 60) return `${m} dk önce`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} sa önce`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} gün önce` : new Date(iso).toLocaleDateString('tr-TR');
}

/** Zil: okunmamış sayısı, açılır bildirim listesi ve tercihler. Dakikada bir ve sekmeye dönünce yenilenir. */
export function NotificationBell() {
  const nav = useNavigate();
  const [data, setData] = useState<{ items: Notification[]; unread: number }>({ items: [], unread: 0 });
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);

  const load = useCallback(async () => { try { setData(await api.notifications()); } catch { /* sessiz */ } }, []);
  useEffect(() => {
    void load();
    const iv = setInterval(load, 60000);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(iv); window.removeEventListener('focus', onFocus); };
  }, [load]);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    setPos({ left: Math.min(r.left, window.innerWidth - 400), bottom: window.innerHeight - r.top + 6 });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);

  const read = async (ids: number[] | 'all') => {
    await api.readNotifications(ids === 'all' ? { all: true } : { ids }).catch(() => undefined);
    await load();
  };

  return (
    <>
      <button ref={btn} title="Bildirimler" aria-label={`Bildirimler${data.unread ? ` (${data.unread} okunmamış)` : ''}`} onClick={() => { setOpen(!open); if (!open) void load(); }}
        className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
        <Bell className="h-4 w-4" />
        {data.unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && pos && createPortal(
        <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)}>
          <div role="dialog" aria-label="Bildirimler" onClick={(e) => e.stopPropagation()} style={{ left: Math.max(8, pos.left), bottom: pos.bottom }}
            className="fixed flex max-h-[70vh] w-[392px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
              <p className="font-semibold">Bildirimler</p>
              {data.unread > 0 && <Badge tone="red">{data.unread} yeni</Badge>}
              <span className="ml-auto flex gap-1">
                {data.unread > 0 && <button title="Tümünü okundu say" onClick={() => void read('all')} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><CheckCheck className="h-4 w-4" /></button>}
                <button title="Bildirim tercihleri" onClick={() => { setOpen(false); setPrefs(true); }} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><Settings2 className="h-4 w-4" /></button>
              </span>
            </div>
            <div className="overflow-y-auto">
              {data.items.length ? data.items.map((n) => (
                <div key={n.id} className={clsx('border-b border-slate-50 px-4 py-2.5 text-sm last:border-0 dark:border-slate-800', !n.read && 'bg-brand-50/50 dark:bg-brand-950/20')}>
                  <div className="flex items-start gap-2">
                    {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-600" />}
                    <div className="min-w-0 flex-1">
                      <button className="text-left font-medium hover:underline" onClick={() => { void read([n.id]); setOpen(false); if (n.link) nav(n.link); }}>{n.title}</button>
                      <p className="mt-0.5 flex items-center gap-2 text-xs text-slate-500"><Badge tone={KIND_TONE[n.kind] ?? 'slate'}>{KIND_LABEL[n.kind] ?? n.kind}</Badge>{ago(n.at)}</p>
                      {n.body && (
                        <p className={clsx('mt-1 whitespace-pre-line text-xs text-slate-600 dark:text-slate-300', expanded !== n.id && 'line-clamp-3')}
                          onClick={() => setExpanded(expanded === n.id ? null : n.id)}>{n.body}</p>
                      )}
                    </div>
                  </div>
                </div>
              )) : <p className="px-4 py-10 text-center text-sm text-slate-500">Bildirim yok. Zam, food cost eşiği, düşük stok ve sayım kaybı olduğunda burada görünür.</p>}
            </div>
          </div>
        </div>,
        document.body,
      )}
      {prefs && <PrefsModal onClose={() => setPrefs(false)} />}
    </>
  );
}

export function PrefsModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [p, setP] = useState<NotifyPrefs | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.prefs().then(setP).catch((e) => toast((e as Error).message, 'err')); }, [toast]);
  const save = async () => {
    if (!p) return;
    setBusy(true);
    try { setP(await api.savePrefs({ email: p.email, kinds: p.kinds, emailMode: p.emailMode })); toast('Bildirim tercihleri kaydedildi'); onClose(); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Bildirim tercihleri" size="sm" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={!p || busy} onClick={save}>Kaydet</Button>
    </>}>
      {!p ? <p className="text-sm text-slate-500">Yükleniyor…</p> : (
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-sm font-medium">Hangi uyarıları görmek istiyorsunuz?</p>
            <div className="space-y-2">
              {p.allowed.map((k) => <div key={k}><Toggle keepEnabled checked={p.kinds.includes(k)} label={KIND_LABEL[k]}
                onChange={(v) => setP({ ...p, kinds: v ? [...p.kinds, k] : p.kinds.filter((x) => x !== k) })} /></div>)}
              {!p.allowed.length && <p className="text-xs text-slate-500">Rolünüz için bildirim yok.</p>}
            </div>
          </div>
          <Field label="E-posta adresi"><Input keepEnabled type="email" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} placeholder="ad@isletme.com" /></Field>
          <Field label="E-posta ile" hint={p.smtp ? undefined : 'Sunucuda e-posta (SMTP) ayarlı değil; ayarlanana kadar e-posta gitmez.'}>
            <Select keepEnabled value={p.emailMode} onChange={(e) => setP({ ...p, emailMode: e.target.value as NotifyPrefs['emailMode'] })}>
              <option value="off">Gönderme</option>
              <option value="instant">Her uyarıda hemen</option>
              <option value="daily">Günlük özet (sabah 08:00)</option>
              <option value="weekly">Haftalık özet (pazartesi)</option>
            </Select>
          </Field>
          {p.smtp && p.email && (
            <Button size="sm" keepEnabled icon={<Mail className="h-3.5 w-3.5" />} onClick={async () => {
              try { await api.savePrefs({ email: p.email, kinds: p.kinds, emailMode: p.emailMode }); await api.testEmail(); toast('Deneme e-postası gönderildi'); } catch (e) { toast((e as Error).message, 'err'); }
            }}>Deneme e-postası gönder</Button>
          )}
        </div>
      )}
    </Modal>
  );
}
