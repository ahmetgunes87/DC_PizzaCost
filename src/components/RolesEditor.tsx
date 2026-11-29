import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Pencil, Plus, RotateCcw, Save, ShieldCheck, Trash2, Undo2 } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ADMIN, DEFAULT_ROLES, PERMS, PERM_INFO, type BuiltinRole, type Perm, type RoleDef } from '../lib/perms';
import { Badge, Button, Card, Field, IconButton, Input, Modal, Select, Textarea, useConfirm, useToast } from './ui';

const same = (a: Perm[], b: Perm[]) => a.length === b.length && a.every((p) => b.includes(p));
/** Raporları göremeyen rol satış sayfaları dışında hiçbir sayfayı açamaz; bu yetkiler boşa düşer */
const UNUSED_WITHOUT_REPORTS: Perm[] = ['ingredients', 'recipes', 'menus', 'suppliers', 'stock', 'settings', 'users'];

/**
 * Rol yetki tablosu. Yönetici yetkileri işaretleyip kaydeder, yeni rol ekler, eklenen rolü siler,
 * varsayılan rolü ilk haline döndürür. Diğer kullanıcılar tabloyu salt okunur görür.
 */
export default function RolesEditor({ userCounts }: { userCounts: Record<string, number> }) {
  const me = useAuth((s) => s.user);
  const roles = useAuth((s) => s.roles);
  const applyRoles = useAuth((s) => s.applyRoles);
  const editable = me?.role === ADMIN;
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [draft, setDraft] = useState<Record<string, Perm[]>>({});
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<RoleDef | 'new' | null>(null);

  // başka sekmede/yöneticide değişmiş olabilir: sayfa açılınca güncel listeyi al
  useEffect(() => { api.roles().then(applyRoles).catch(() => {}); }, [applyRoles]);

  const permsOf = (r: RoleDef) => draft[r.id] ?? r.perms;
  const dirty = useMemo(() => roles.filter((r) => draft[r.id] && !same(draft[r.id], r.perms)), [roles, draft]);
  const groups = useMemo(() => [...new Set(PERMS.map((p) => PERM_INFO[p].group))], []);

  const toggle = (r: RoleDef, p: Perm) => {
    const cur = permsOf(r);
    const next = cur.includes(p) ? cur.filter((x) => x !== p) : PERMS.filter((x) => x === p || cur.includes(x));
    setDraft({ ...draft, [r.id]: next });
  };

  const run = async (fn: () => Promise<RoleDef[]>, ok: string) => {
    setBusy(true);
    try { applyRoles(await fn()); toast(ok); return true; } catch (e) { toast((e as Error).message, 'err'); return false; } finally { setBusy(false); }
  };

  const save = async () => {
    const affected = dirty.reduce((a, r) => a + (userCounts[r.id] ?? 0), 0);
    if (!(await confirm(<>{dirty.map((r) => r.label).join(', ')} rolünün yetkileri güncellensin mi?{affected ? <> Bu rollerdeki {affected} kullanıcının yetkisi hemen değişir.</> : null}</>, { title: 'Rol yetkilerini kaydet', okLabel: 'Kaydet', tone: 'primary' }))) return;
    setBusy(true);
    try {
      let list: RoleDef[] = roles;
      for (const r of dirty) list = await api.updateRole(r.id, { perms: draft[r.id] });
      applyRoles(list);
      setDraft({});
      toast('Rol yetkileri kaydedildi');
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };

  const remove = async (r: RoleDef) => {
    if (r.builtin) {
      if (!(await confirm(`"${r.label}" rolü varsayılan yetkilerine döndürülsün mü?`, { title: 'Varsayılana döndür', okLabel: 'Döndür', tone: 'primary' }))) return;
      if (await run(() => api.deleteRole(r.id), 'Rol varsayılana döndürüldü')) setDraft((d) => { const n = { ...d }; delete n[r.id]; return n; });
      return;
    }
    if (!(await confirm(`"${r.label}" rolü silinsin mi?`, { title: 'Rolü sil', okLabel: 'Sil' }))) return;
    await run(() => api.deleteRole(r.id), 'Rol silindi');
  };

  return (
    <Card className="mt-4" title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Roller ve yetkiler</span>}
      actions={editable && <>
        {dirty.length > 0 && <Button size="sm" variant="ghost" icon={<Undo2 className="h-3.5 w-3.5" />} onClick={() => setDraft({})}>Vazgeç</Button>}
        <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setEdit('new')}>Yeni rol</Button>
        <Button size="sm" variant="primary" icon={<Save className="h-3.5 w-3.5" />} disabled={!dirty.length || busy} onClick={() => void save()}>
          Kaydet{dirty.length ? ` (${dirty.length})` : ''}
        </Button>
      </>}>
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="align-bottom">
              <th className="w-72 pb-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Yetki</th>
              {roles.map((r) => {
                const p = permsOf(r);
                const unused = !p.includes('reports') && p.some((x) => UNUSED_WITHOUT_REPORTS.includes(x));
                return (
                  <th key={r.id} className="min-w-[110px] px-2 pb-2 text-center font-normal">
                    <p className="font-semibold" title={r.description}>{r.label}</p>
                    <p className="text-[11px] text-slate-500">{userCounts[r.id] ?? 0} kullanıcı</p>
                    <div className="mt-1 flex min-h-[28px] flex-wrap items-center justify-center gap-0.5">
                      {r.id === ADMIN && <Badge tone="brand">Sabit</Badge>}
                      {!r.builtin && <Badge tone="purple">Özel</Badge>}
                      {r.customized && <Badge tone="amber">Değişti</Badge>}
                      {draft[r.id] && !same(draft[r.id], r.perms) && <Badge tone="blue">Kaydedilmedi</Badge>}
                      {unused && <span title="Raporları görme yetkisi kapalı: bu rol yalnızca Satış Girişi ve POS Aktarımı sayfalarını açabildiği için diğer düzenleme yetkileri kullanılamaz"><AlertTriangle className="h-3.5 w-3.5 text-amber-500" /></span>}
                    </div>
                    {editable && r.id !== ADMIN && (
                      <div className="flex justify-center">
                        <IconButton title="Ad ve açıklama" onClick={() => setEdit(r)}><Pencil className="h-3.5 w-3.5" /></IconButton>
                        {r.builtin
                          ? <IconButton title="Varsayılan yetkilere döndür" disabled={!r.customized || busy} onClick={() => void remove(r)}><RotateCcw className="h-3.5 w-3.5" /></IconButton>
                          : <IconButton title={userCounts[r.id] ? 'Bu rolde kullanıcı var; önce başka rol verin' : 'Rolü sil'} disabled={!!userCounts[r.id] || busy} className="hover:text-rose-600" onClick={() => void remove(r)}><Trash2 className="h-3.5 w-3.5" /></IconButton>}
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr><td colSpan={roles.length + 1} className="pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g}</td></tr>
              {PERMS.filter((p) => PERM_INFO[p].group === g).map((p) => (
                <tr key={p} className="border-t border-slate-100 hover:bg-slate-50/70 dark:border-slate-800 dark:hover:bg-slate-800/40">
                  <td className="py-2 pr-3">
                    <p className="font-medium">{PERM_INFO[p].label}</p>
                    <p className="text-xs text-slate-500">{PERM_INFO[p].hint}</p>
                  </td>
                  {roles.map((r) => {
                    const on = permsOf(r).includes(p);
                    const changed = draft[r.id] && on !== r.perms.includes(p);
                    const locked = !editable || r.id === ADMIN;
                    return (
                      <td key={r.id} className={clsx('px-2 text-center', changed && 'bg-blue-50 dark:bg-blue-950/30')}>
                        <input type="checkbox" aria-label={`${r.label}: ${PERM_INFO[p].label}`} checked={on} disabled={locked} onChange={() => toggle(r, p)}
                          className="h-4 w-4 cursor-pointer accent-brand-600 disabled:cursor-default disabled:opacity-60" />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        {editable
          ? 'Yetki değişiklikleri kaydedildiği anda o roldeki tüm kullanıcılar için geçerli olur. Yönetici rolü her zaman tüm yetkilere sahiptir. Değiştirilen varsayılan roller ↺ ile ilk haline döndürülebilir.'
          : 'Rolleri ve yetkilerini yalnızca yöneticiler değiştirebilir.'}
      </p>
      {edit && <RoleModal role={edit === 'new' ? null : edit} roles={roles} onClose={() => setEdit(null)} onSaved={(list) => { applyRoles(list); setEdit(null); }} />}
      {dialog}
    </Card>
  );
}

function RoleModal({ role, roles, onClose, onSaved }: { role: RoleDef | null; roles: RoleDef[]; onClose: () => void; onSaved: (list: RoleDef[]) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ label: role?.label ?? '', description: role?.description ?? '', copyFrom: 'viewer' });
  const [busy, setBusy] = useState(false);
  const builtinDefault = role?.builtin ? DEFAULT_ROLES[role.id as BuiltinRole] : null;
  return (
    <Modal open onClose={onClose} title={role ? `Rolü düzenle: ${role.label}` : 'Yeni rol'} size="sm" footer={<>
      <Button onClick={onClose}>Vazgeç</Button>
      <Button variant="primary" disabled={busy || !f.label.trim()} onClick={async () => {
        setBusy(true);
        try {
          const list = role
            ? await api.updateRole(role.id, { label: f.label.trim(), description: f.description.trim() })
            : await api.createRole({ label: f.label.trim(), description: f.description.trim(), perms: roles.find((r) => r.id === f.copyFrom)?.perms ?? [] });
          toast(role ? 'Rol güncellendi' : 'Rol oluşturuldu — yetkilerini tablodan düzenleyebilirsiniz');
          onSaved(list);
        } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
      }}>{role ? 'Kaydet' : 'Oluştur'}</Button>
    </>}>
      <div className="space-y-3">
        <Field label="Rol adı" hint={builtinDefault && builtinDefault.label !== f.label ? `Varsayılan ad: ${builtinDefault.label}` : undefined}>
          <Input autoFocus value={f.label} maxLength={100} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="ör. Vardiya sorumlusu" />
        </Field>
        <Field label="Açıklama" hint="Kullanıcı eklerken rol seçiminde gösterilir">
          <Textarea rows={2} value={f.description} maxLength={400} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        {!role && (
          <Field label="Başlangıç yetkileri" hint="Seçilen rolün yetkileri kopyalanır; sonra tablodan değiştirebilirsiniz">
            <Select value={f.copyFrom} onChange={(e) => setF({ ...f, copyFrom: e.target.value })}>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              <option value="">Hiçbiri (yetkisiz)</option>
            </Select>
          </Field>
        )}
      </div>
    </Modal>
  );
}
