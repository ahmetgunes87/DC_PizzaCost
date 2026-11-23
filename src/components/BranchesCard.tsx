import { useState } from 'react';
import { Plus, Store, Trash2 } from 'lucide-react';
import { api, type Branch } from '../lib/api';
import { useBranch } from '../lib/branch';
import { useCan } from '../lib/auth';
import { useStore } from '../store';
import { Badge, Button, Card, IconButton, Input, Select, Toggle, tableCls, useConfirm, useToast } from './ui';

/** Ayarlar: şube tanımları. Stok, satış, sayım, hazırlık, sipariş ve fatura şubeye aittir; reçeteler ortaktır. */
export function BranchesCard() {
  const { branches, load } = useBranch();
  const menus = useStore((s) => s.menus);
  const canEdit = useCan('settings');
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [name, setName] = useState('');
  const save = async (b: Partial<Branch> & { name: string }, msg = 'Şube kaydedildi') => {
    try { await api.saveBranch(b); toast(msg); await load(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card title={<span className="flex items-center gap-2"><Store className="h-4 w-4" /> Şubeler</span>} padded={false}>
      <table className={tableCls}>
        <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <th className="px-3 py-2">Şube</th><th className="w-56 px-3 py-2">Fiyatlar (menü)</th><th className="w-28 px-3 py-2">Durum</th><th className="w-10"></th>
        </tr></thead>
        <tbody>
          {branches.map((b) => (
            <tr key={b.id}>
              <td>
                <Input key={b.name} defaultValue={b.name} disabled={!canEdit} className="h-8" onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== b.name) void save({ ...b, name: v }); }} />
                {b.id === 'main' && <Badge className="mt-1">Ana şube</Badge>}
              </td>
              <td>
                <Select className="h-8 text-xs" value={b.menuId ?? ''} disabled={!canEdit} onChange={(e) => void save({ ...b, menuId: e.target.value || null })}>
                  <option value="">Tüm menüler (ilk bulunan fiyat)</option>
                  {menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              </td>
              <td>{b.id === 'main' ? <Badge tone="green">Aktif</Badge> : <Toggle checked={b.active} label={b.active ? 'Aktif' : 'Pasif'} onChange={(v) => void save({ ...b, active: v }, v ? 'Şube aktif' : 'Şube pasif yapıldı')} />}</td>
              <td>{canEdit && b.id !== 'main' && <IconButton title="Sil" className="hover:text-rose-600" onClick={async () => {
                if (!(await confirm(`"${b.name}" silinsin mi? Kaydı olan şube silinemez, pasif yapılabilir.`))) return;
                try { await api.deleteBranch(b.id); toast('Şube silindi'); await load(); } catch (e) { toast((e as Error).message, 'err'); }
              }}><Trash2 className="h-3.5 w-3.5" /></IconButton>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit && (
        <div className="flex gap-2 border-t border-slate-100 p-3 dark:border-slate-800">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Yeni şube adı (ör. Kadıköy)" className="h-8 flex-1" />
          <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} disabled={!name.trim()} onClick={async () => { await save({ name: name.trim(), sortOrder: branches.length }, 'Şube eklendi'); setName(''); }}>Şube ekle</Button>
        </div>
      )}
      <p className="border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">
        Stok, satış, sayım, hazırlık, sipariş ve faturalar şubeye aittir; hammadde, reçete ve maliyetler ortaktır. Şube fiyatları için her şubeye bir menü atayın
        (Menüler'den şubeye özel menü oluşturabilirsiniz). Çalışılan şube sol menünün üstünden seçilir; kullanıcıların erişebildiği şubeler Kullanıcılar sayfasından ayarlanır.
      </p>
      {dialog}
    </Card>
  );
}
