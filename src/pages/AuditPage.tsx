import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, type AuditEntry } from '../lib/api';
import type { User } from '../lib/perms';
import { today } from '../lib/format';
import { AuditRow } from '../components/AuditList';
import { Button, Card, EmptyState, Field, Input, PageHeader, SearchInput, Select, useToast } from '../components/ui';
import { exportSheetsXlsx } from '../lib/excel';

const ENTITIES: [string, string][] = [
  ['', 'Tümü'], ['products', 'Ürün'], ['subRecipes', 'Ara reçete'], ['ingredients', 'Hammadde'], ['menus', 'Menü'], ['toppings', 'Topping'],
  ['suppliers', 'Tedarikçi'], ['supplierItems', 'Tedarikçi fiyatı'], ['orders', 'Satış girişi'], ['purchaseOrders', 'Satın alma siparişi'], ['invoices', 'Fatura'], ['stock', 'Stok hareketi'], ['settings', 'Ayarlar'],
  ['users', 'Kullanıcı / oturum'], ['roles', 'Rol'], ['data', 'Yedek / sıfırlama'],
];
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export default function AuditPage() {
  const toast = useToast();
  const [users, setUsers] = useState<User[]>([]);
  const [f, setF] = useState({ entity: '', user: '', from: daysAgo(30), to: today(), q: '' });
  const [items, setItems] = useState<AuditEntry[] | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => { api.users().then(setUsers).catch(() => {}); }, []);
  const load = useCallback(() => {
    setItems(null);
    api.audit({ ...f, limit: 1000 }).then(setItems).catch((e) => { toast((e as Error).message, 'err'); setItems([]); });
  }, [f, toast]);
  useEffect(load, [load]);
  // yazarken her tuşta istek atmamak için arama gecikmeli uygulanır
  useEffect(() => { const t = setTimeout(() => setF((x) => ({ ...x, q })), 400); return () => clearTimeout(t); }, [q]);

  const byDay = useMemo(() => {
    const m = new Map<string, AuditEntry[]>();
    for (const e of items ?? []) {
      const d = new Date(e.at).toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    return [...m.entries()];
  }, [items]);

  return (
    <div>
      <PageHeader title="Değişiklik Geçmişi" subtitle="Kim, ne zaman, neyi değiştirdi. Fiyat, reçete, menü, stok, satış ve kullanıcı işlemleri kaydedilir."
        actions={<>
          <Button icon={<RefreshCw className="h-4 w-4" />} onClick={load}>Yenile</Button>
          <Button disabled={!items?.length} onClick={() => exportSheetsXlsx('Değişiklik geçmişi', [{
            name: 'Değişiklik geçmişi',
            rows: (items ?? []).map((e) => ({
              Zaman: new Date(e.at).toLocaleString('tr-TR'), Kullanıcı: e.userName, İşlem: e.action, Tür: e.entityLabel, Kayıt: e.entityName,
              Değişiklikler: (e.changes ?? []).map((c) => `${c.f}${c.from !== undefined || c.to !== undefined ? `: ${c.from ?? ''} → ${c.to ?? ''}` : ''}`).join('; '),
            })),
          }])}>Excel'e aktar</Button>
        </>} />
      <Card className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Tür"><Select value={f.entity} onChange={(e) => setF({ ...f, entity: e.target.value })}>{ENTITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Kullanıcı"><Select value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })}><option value="">Tümü</option>{users.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}</Select></Field>
          <Field label="Başlangıç"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="Bitiş"><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field label="Ara"><SearchInput value={q} onChange={setQ} placeholder="Kayıt adı, kullanıcı, değer…" /></Field>
        </div>
      </Card>
      {items === null ? <p className="py-10 text-center text-sm text-slate-500">Yükleniyor…</p> : items.length ? (
        <div className="space-y-4">
          {byDay.map(([day, list]) => (
            <Card key={day} title={<span className="capitalize">{day}</span>} padded={false} actions={<span className="text-xs text-slate-500">{list.length} kayıt</span>}>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">{list.map((e) => <AuditRow key={e.id} e={e} />)}</ul>
            </Card>
          ))}
          {items.length >= 1000 && <p className="text-center text-xs text-slate-500">İlk 1000 kayıt gösteriliyor; tarih aralığını daraltın.</p>}
        </div>
      ) : <Card><EmptyState title="Bu filtrede kayıt yok" /></Card>}
    </div>
  );
}
