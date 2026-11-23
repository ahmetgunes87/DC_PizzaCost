import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, LogIn, LogOut, Minus, Pencil, Plus, RotateCcw, Upload, UserCog, KeyRound, Download } from 'lucide-react';
import { clsx } from 'clsx';
import { api, type AuditEntry } from '../lib/api';
import { money } from '../lib/format';
import { useStore } from '../store';
import { Badge, Card, EmptyState } from './ui';

export const ACTION: Record<string, { label: string; tone: 'green' | 'blue' | 'red' | 'slate' | 'amber' | 'purple'; icon: typeof Plus }> = {
  create: { label: 'Oluşturma', tone: 'green', icon: Plus },
  update: { label: 'Güncelleme', tone: 'blue', icon: Pencil },
  delete: { label: 'Silme', tone: 'red', icon: Minus },
  import: { label: 'Yedekten dönüş', tone: 'amber', icon: Upload },
  reset: { label: 'Sıfırlama', tone: 'amber', icon: RotateCcw },
  export: { label: 'Yedek alma', tone: 'slate', icon: Download },
  login: { label: 'Giriş', tone: 'slate', icon: LogIn },
  logout: { label: 'Çıkış', tone: 'slate', icon: LogOut },
  password: { label: 'Şifre', tone: 'purple', icon: KeyRound },
  user: { label: 'Kullanıcı', tone: 'purple', icon: UserCog },
};

const fmtTime = (iso: string) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Değişiklik değerini okunur hale getirir (para alanları ₺, boş değerler —) */
function val(field: string, v: unknown) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
  if (typeof v === 'number' && /fiyat|price|tutar/i.test(field)) return money(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function entityLink(e: AuditEntry): string | null {
  if (!e.entityId) return null;
  if (e.entity === 'products') return `/urunler/${e.entityId}`;
  if (e.entity === 'subRecipes') return `/ara-receteler/${e.entityId}`;
  if (e.entity === 'ingredients') return `/hammaddeler?id=${e.entityId}`;
  if (e.entity === 'menus') return `/menuler/${e.entityId}`;
  return null;
}

export function ChangeList({ e, limit = 20 }: { e: AuditEntry; limit?: number }) {
  const ingName = useStore((s) => (id: string) => s.ingredients.find((i) => i.id === id)?.name);
  const [all, setAll] = useState(false);
  const ch = e.changes ?? [];
  if (!ch.length) return null;
  const shown = all ? ch : ch.slice(0, limit);
  return (
    <ul className="mt-1 space-y-0.5 break-words text-xs text-slate-600 [overflow-wrap:anywhere] dark:text-slate-300">
      {shown.map((c, k) => {
        // stok hareketlerinde alan adı hammadde id'sidir
        const f = e.entity === 'stock' ? ingName(c.f) ?? c.f : c.f;
        return (
          <li key={k}>
            <span className="font-medium">{f}</span>
            {(c.from !== undefined || c.to !== undefined) && <>: {c.from !== undefined && <span className="text-slate-400 line-through decoration-slate-300">{val(c.f, c.from)}</span>}{c.from !== undefined && c.to !== undefined && ' → '}{c.to !== undefined && <span>{val(c.f, c.to)}</span>}</>}
          </li>
        );
      })}
      {ch.length > limit && <li><button className="text-brand-700 hover:underline dark:text-brand-400" onClick={() => setAll(!all)}>{all ? 'Daha az göster' : `+ ${ch.length - limit} değişiklik daha`}</button></li>}
    </ul>
  );
}

export function AuditRow({ e, showEntity = true }: { e: AuditEntry; showEntity?: boolean }) {
  const a = ACTION[e.action] ?? { label: e.action, tone: 'slate' as const, icon: Pencil };
  const link = entityLink(e);
  return (
    <li className="flex gap-3 px-4 py-3">
      <span className={clsx('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
        a.tone === 'green' && 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950', a.tone === 'blue' && 'bg-sky-50 text-sky-600 dark:bg-sky-950',
        a.tone === 'red' && 'bg-rose-50 text-rose-600 dark:bg-rose-950', a.tone === 'amber' && 'bg-amber-50 text-amber-600 dark:bg-amber-950',
        a.tone === 'purple' && 'bg-violet-50 text-violet-600 dark:bg-violet-950', a.tone === 'slate' && 'bg-slate-100 text-slate-500 dark:bg-slate-800')}>
        <a.icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <b>{e.userName?.replace(/ \(.*\)$/, '') ?? 'Sistem'}</b>
          <span className="text-slate-500"> · {a.label}</span>
          {showEntity && <> · <span className="text-slate-500">{e.entityLabel}</span>{e.entityName && <>: {link ? <Link to={link} className="font-medium hover:underline">{e.entityName}</Link> : <span className="font-medium">{e.entityName}</span>}</>}</>}
        </p>
        <ChangeList e={e} />
      </div>
      <time className="shrink-0 text-xs tabular-nums text-slate-400" dateTime={e.at}>{fmtTime(e.at)}</time>
    </li>
  );
}

/** Tek bir kaydın değişiklik geçmişi (ürün, ara reçete, hammadde, menü detaylarında) */
export function RecordHistory({ entity, entityId, title = 'Değişiklik geçmişi' }: { entity: string; entityId: string; title?: string }) {
  const [items, setItems] = useState<AuditEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // kaydedildikçe yenilensin: kaydın kendisi değişince tekrar yükle
  const marker = useStore((s) => JSON.stringify((s as unknown as Record<string, { id: string }[]>)[entity]?.find?.((x) => x.id === entityId) ?? null).length);
  useEffect(() => {
    let alive = true;
    api.audit({ entity, entityId, limit: 100 }).then((r) => alive && setItems(r)).catch((e) => alive && setErr((e as Error).message));
    return () => { alive = false; };
  }, [entity, entityId, marker]);
  return (
    <Card title={<span className="flex items-center gap-2"><History className="h-4 w-4" /> {title}</span>} padded={false}>
      {err ? <p className="p-4 text-sm text-rose-600">{err}</p> : items === null ? <p className="p-4 text-sm text-slate-500">Yükleniyor…</p> : items.length ? (
        <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">{items.map((e) => <AuditRow key={e.id} e={e} showEntity={false} />)}</ul>
      ) : <EmptyState title="Kayıtlı değişiklik yok">Bu kayıt kullanıcı girişi özelliğinden önce oluşturulmuş ve o tarihten beri değiştirilmemiş.</EmptyState>}
    </Card>
  );
}

export const auditBadge = (a: string) => <Badge tone={ACTION[a]?.tone ?? 'slate'}>{ACTION[a]?.label ?? a}</Badge>;
