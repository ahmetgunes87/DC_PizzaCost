import { useCallback, useEffect, useState } from 'react';
import { useBranch } from '../lib/branch';
import { KeyRound, Plus, Power, PowerOff, ShieldCheck } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api';
import { ROLES, type Role, type User } from '../lib/perms';
import { useAuth } from '../lib/auth';
import { Badge, Button, Card, Field, IconButton, Input, Modal, PageHeader, Select, TextInlineEdit, tableCls, useConfirm, useToast } from '../components/ui';

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

/** Okunması ve yazdırılması kolay geçici şifre (karışan harfler hariç) */
function tempPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz', digits = '23456789';
  const pick = (s: string, n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => s[x % s.length]).join('');
  return `${pick(letters, 1).toUpperCase()}${pick(letters, 4)}${pick(digits, 4)}`;
}

export default function UsersPage() {
  const me = useAuth((s) => s.user);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [users, setUsers] = useState<User[] | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [shownPw, setShownPw] = useState<{ user: string; password: string } | null>(null);
  const branches = useBranch((x) => x.branches);
  const multi = branches.length > 1;

  const load = useCallback(() => { api.users().then(setUsers).catch((e) => toast((e as Error).message, 'err')); }, [toast]);
  useEffect(load, [load]);

  const update = async (u: User, patch: Partial<Pick<User, 'displayName' | 'role' | 'active' | 'branches'>>) => {
    try { await api.updateUser(u.id, patch); toast('Kullanıcı güncellendi'); load(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const resetPw = async (u: User) => {
    if (!(await confirm(<>"{u.displayName}" için geçici şifre oluşturulsun mu? Kullanıcının açık oturumları kapanır ve ilk girişte yeni şifre belirlemesi istenir.</>, { title: 'Şifre sıfırla', okLabel: 'Sıfırla', tone: 'primary' }))) return;
    const pw = tempPassword();
    try { await api.resetPassword(u.id, pw); setShownPw({ user: u.username, password: pw }); load(); } catch (e) { toast((e as Error).message, 'err'); }
  };

  return (
    <div>
      <PageHeader title="Kullanıcılar" subtitle="Kullanıcı ekleyin, rol verin, pasif yapın, şifre sıfırlayın. Yeni kullanıcılar ilk girişte kendi şifrelerini belirler."
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>Kullanıcı ekle</Button>} />

      <Card padded={false}>
        <div className="overflow-x-auto">
          <table className={clsx(tableCls, 'min-w-[860px]')}>
            <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2">Ad soyad</th><th className="px-3 py-2">Kullanıcı adı</th><th className="w-48 px-3 py-2">Rol</th>
              {multi && <th className="px-3 py-2">Şubeler</th>}
              <th className="px-3 py-2">Durum</th><th className="px-3 py-2">Son giriş</th><th className="w-24 px-3 py-2"></th>
            </tr></thead>
            <tbody>
              {(users ?? []).map((u) => {
                const self = u.id === me?.id;
                return (
                  <tr key={u.id} className={clsx(!u.active && 'text-slate-400')}>
                    <td className="w-56"><TextInlineEdit value={u.displayName} onChange={(v) => void update(u, { displayName: v })} className="font-medium" />{self && <Badge tone="brand" className="ml-1">Siz</Badge>}</td>
                    <td className="font-mono text-xs">{u.username}</td>
                    <td>
                      <Select className="h-8 text-xs" value={u.role} disabled={self} title={self ? 'Kendi rolünüzü değiştiremezsiniz' : ROLES[u.role].description}
                        onChange={(e) => void update(u, { role: e.target.value as Role })}>
                        {(Object.keys(ROLES) as Role[]).map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
                      </Select>
                    </td>
                    {multi && <td className="text-xs">
                      {u.role === 'admin' ? <span className="text-slate-500">Tümü (yönetici)</span> : (
                        <details className="relative">
                          <summary className="cursor-pointer list-none rounded-md px-2 py-1 ring-1 ring-slate-200 hover:bg-slate-50 dark:ring-slate-700 dark:hover:bg-slate-800">
                            {u.branches?.length ? u.branches.map((id) => branches.find((b) => b.id === id)?.name ?? id).join(', ') : 'Tümü'}
                          </summary>
                          <div className="absolute z-20 mt-1 w-56 space-y-1 rounded-lg bg-white p-2 shadow-lg ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                            {branches.map((b) => {
                              const on = !u.branches?.length || u.branches.includes(b.id);
                              return (
                                <label key={b.id} className="flex items-center gap-2 py-0.5">
                                  <input type="checkbox" checked={on} onChange={(e) => {
                                    const cur = u.branches?.length ? u.branches : branches.map((x) => x.id);
                                    const next = e.target.checked ? [...new Set([...cur, b.id])] : cur.filter((x) => x !== b.id);
                                    if (!next.length) { toast('En az bir şube seçili olmalı', 'err'); return; }
                                    void update(u, { branches: next.length === branches.length ? null : next });
                                  }} />{b.name}{!b.active && <span className="text-slate-400">(pasif)</span>}
                                </label>
                              );
                            })}
                          </div>
                        </details>
                      )}
                    </td>}
                    <td>
                      {u.active ? <Badge tone="green">Aktif</Badge> : <Badge>Pasif</Badge>}
                      {u.mustChangePassword && u.active && <Badge tone="amber" className="ml-1">İlk girişte şifre belirleyecek</Badge>}
                    </td>
                    <td className="text-xs tabular-nums text-slate-500">{fmt(u.lastLoginAt)}</td>
                    <td>
                      <div className="flex justify-end">
                        <IconButton title="Geçici şifre oluştur" onClick={() => void resetPw(u)} disabled={self}><KeyRound className="h-4 w-4" /></IconButton>
                        <IconButton title={u.active ? 'Pasif yap (oturumu kapanır)' : 'Aktif yap'} disabled={self}
                          className={u.active ? 'hover:text-rose-600' : 'hover:text-emerald-600'}
                          onClick={async () => {
                            if (u.active && !(await confirm(`"${u.displayName}" pasif yapılsın mı? Açık oturumu hemen kapanır ve giriş yapamaz.`, { title: 'Kullanıcıyı pasif yap', okLabel: 'Pasif yap' }))) return;
                            void update(u, { active: !u.active });
                          }}>
                          {u.active ? <PowerOff className="h-4 w-4" /> : <Power className="h-4 w-4" />}
                        </IconButton>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {users === null && <tr><td colSpan={multi ? 7 : 6} className="py-8 text-center text-slate-500">Yükleniyor…</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-4" title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Roller</span>}>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(ROLES) as Role[]).map((r) => (
            <div key={r} className="rounded-lg p-3 ring-1 ring-slate-200 dark:ring-slate-800">
              <dt className="font-medium">{ROLES[r].label}</dt>
              <dd className="mt-1 text-xs text-slate-500">{ROLES[r].description}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-slate-500">Tüm roller (Kasa hariç) uygulamadaki verileri görebilir; değiştirme yetkisi role göre sınırlıdır. Kasa yalnızca Satış Girişi sayfasını görür.</p>
      </Card>

      {addOpen && <AddUser onClose={() => setAddOpen(false)} onCreated={(u, pw) => { setAddOpen(false); setShownPw({ user: u.username, password: pw }); load(); }} />}
      <Modal open={!!shownPw} onClose={() => setShownPw(null)} title="Geçici şifre" size="sm" footer={<Button variant="primary" onClick={() => setShownPw(null)}>Not aldım, kapat</Button>}>
        <p className="text-sm text-slate-600 dark:text-slate-300">Bu bilgileri kullanıcıya iletin. Şifre bir daha gösterilmeyecek; kullanıcı ilk girişte kendi şifresini belirleyecek.</p>
        <div className="mt-3 rounded-lg bg-slate-50 p-3 font-mono text-sm dark:bg-slate-800">
          <p>Kullanıcı adı: <b>{shownPw?.user}</b></p>
          <p>Geçici şifre: <b>{shownPw?.password}</b></p>
        </div>
      </Modal>
      {dialog}
    </div>
  );
}

function AddUser({ onClose, onCreated }: { onClose: () => void; onCreated: (u: User, pw: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ displayName: '', username: '', role: 'viewer' as Role, password: tempPassword() });
  const [busy, setBusy] = useState(false);
  const suggest = (name: string) => name.toLocaleLowerCase('tr').trim().replace(/[çğıöşü]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[c] ?? c).replace(/\s+/g, '.').replace(/[^a-z0-9._-]/g, '');
  return (
    <Modal open onClose={onClose} title="Kullanıcı ekle" size="sm" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={busy || !f.username} onClick={async () => {
        setBusy(true);
        try { const u = await api.createUser(f); onCreated(u, f.password); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
      }}>Oluştur</Button>
    </>}>
      <div className="space-y-3">
        <Field label="Ad soyad"><Input autoFocus value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value, username: f.username && f.username !== suggest(f.displayName) ? f.username : suggest(e.target.value) })} /></Field>
        <Field label="Kullanıcı adı" hint="Girişte kullanılır; Türkçe karakter ve boşluk olmadan"><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
        <Field label="Rol" hint={ROLES[f.role].description}>
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{(Object.keys(ROLES) as Role[]).map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}</Select>
        </Field>
        <Field label="Geçici şifre" hint="Kullanıcı ilk girişte değiştirmek zorunda"><Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className="font-mono" /></Field>
      </div>
    </Modal>
  );
}
