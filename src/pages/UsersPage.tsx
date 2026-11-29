import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBranch } from '../lib/branch';
import { KeyRound, Plus, Power, PowerOff } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api';
import { ADMIN, getRole, type Role, type RoleDef, type User } from '../lib/perms';
import RolesEditor from '../components/RolesEditor';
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
  const roles = useAuth((s) => s.roles);
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [users, setUsers] = useState<User[] | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [shownPw, setShownPw] = useState<{ user: string; password: string } | null>(null);
  const branches = useBranch((x) => x.branches);
  const multi = branches.length > 1;

  const userCounts = useMemo(() => (users ?? []).reduce<Record<string, number>>((a, u) => ({ ...a, [u.role]: (a[u.role] ?? 0) + 1 }), {}), [users]);
  // yönetici olmayan kullanıcı yöneticisi (rolüne kullanıcı yetkisi verilmiş biri) yönetici rolü veremez
  const assignable = roles.filter((r) => r.id !== ADMIN || me?.role === ADMIN);
  /** Hücre özeti: erişilen şubeler ve şubeye özel roller (ör. "Tümü · Beykoz: Şef") */
  const branchSummary = (u: User) => {
    const name = (id: string) => branches.find((b) => b.id === id)?.name ?? id;
    const access = u.branches?.length ? u.branches.map(name).join(', ') : 'Tümü';
    const special = Object.entries(u.branchRoles ?? {}).filter(([b]) => !u.branches?.length || u.branches.includes(b))
      .map(([b, r]) => `${name(b)}: ${getRole(r)?.label ?? r}`);
    return special.length ? `${access} · ${special.join(', ')}` : access;
  };
  const load = useCallback(() => { api.users().then(setUsers).catch((e) => toast((e as Error).message, 'err')); }, [toast]);
  useEffect(load, [load]);

  const update = async (u: User, patch: Partial<Pick<User, 'displayName' | 'role' | 'active' | 'branches' | 'branchRoles'>>) => {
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
              <th className="px-3 py-2">Ad soyad</th><th className="px-3 py-2">Kullanıcı adı</th><th className="w-48 px-3 py-2">{multi ? 'Varsayılan rol' : 'Rol'}</th>
              {multi && <th className="px-3 py-2">Şubeler ve şube rolleri</th>}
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
                      <Select className="h-8 text-xs" value={u.role} disabled={self || (u.role === ADMIN && me?.role !== ADMIN)} title={self ? 'Kendi rolünüzü değiştiremezsiniz' : getRole(u.role)?.description}
                        onChange={(e) => void update(u, { role: e.target.value as Role })}>
                        {!getRole(u.role) && <option value={u.role}>{u.role} (silinmiş rol)</option>}
                        {(u.role === ADMIN ? roles : assignable).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                      </Select>
                    </td>
                    {multi && <td className="text-xs">
                      {u.role === ADMIN ? <span className="text-slate-500">Tümü (yönetici)</span> : (
                        <details className="relative">
                          <summary className="cursor-pointer list-none rounded-md px-2 py-1 ring-1 ring-slate-200 hover:bg-slate-50 dark:ring-slate-700 dark:hover:bg-slate-800">
                            {branchSummary(u)}
                          </summary>
                          <div className="absolute z-20 mt-1 w-[26rem] space-y-1 rounded-lg bg-white p-2 shadow-lg ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                            <p className="px-1 pb-1 text-[11px] text-slate-500">Erişebildiği şubeler ve her şubedeki rolü. "Varsayılan" seçiliyse kullanıcının genel rolü geçerlidir.</p>
                            {branches.map((b) => {
                              const on = !u.branches?.length || u.branches.includes(b.id);
                              return (
                                <div key={b.id} className="flex items-center gap-2 py-0.5">
                                  <label className="flex min-w-0 flex-1 items-center gap-2">
                                    <input type="checkbox" checked={on} disabled={self} onChange={(e) => {
                                      const cur = u.branches?.length ? u.branches : branches.map((x) => x.id);
                                      const next = e.target.checked ? [...new Set([...cur, b.id])] : cur.filter((x) => x !== b.id);
                                      if (!next.length) { toast('En az bir şube seçili olmalı', 'err'); return; }
                                      void update(u, { branches: next.length === branches.length ? null : next });
                                    }} />
                                    <span className="truncate">{b.name}</span>{!b.active && <span className="text-slate-400">(pasif)</span>}
                                  </label>
                                  <Select className="h-7 w-48 shrink-0 text-xs" value={u.branchRoles?.[b.id] ?? ''} disabled={!on || self}
                                    title={self ? 'Kendi rolünüzü değiştiremezsiniz' : undefined}
                                    onChange={(e) => {
                                      const next = { ...(u.branchRoles ?? {}) };
                                      if (e.target.value) next[b.id] = e.target.value; else delete next[b.id];
                                      void update(u, { branchRoles: next });
                                    }}>
                                    <option value="">Varsayılan ({getRole(u.role)?.label ?? u.role})</option>
                                    {roles.filter((r) => r.id !== ADMIN).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                                  </Select>
                                </div>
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

      <RolesEditor userCounts={userCounts} />

      {addOpen && <AddUser roles={assignable} onClose={() => setAddOpen(false)} onCreated={(u, pw) => { setAddOpen(false); setShownPw({ user: u.username, password: pw }); load(); }} />}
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

function AddUser({ roles, onClose, onCreated }: { roles: RoleDef[]; onClose: () => void; onCreated: (u: User, pw: string) => void }) {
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
        <Field label="Rol" hint={getRole(f.role)?.description}>
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select>
        </Field>
        <Field label="Geçici şifre" hint="Kullanıcı ilk girişte değiştirmek zorunda"><Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className="font-mono" /></Field>
      </div>
    </Modal>
  );
}
