import { describe, expect, it } from 'vitest';
import { afterEach } from 'vitest';
import { COLLECTION_PERM, DEFAULT_ROLES, PERMS, PERM_INFO, canEditMenu, effectiveRole, canUser, getRole, homeFor, pageAllowed, roleList, setRoles, type RoleDef, type User } from './perms';
// @ts-expect-error JS modülü
import * as server from '../../server/perms.js';

describe('yetki tablosu', () => {
  it('arayüz ve sunucu aynı yetki tablosunu kullanır', () => {
    expect(PERMS).toEqual(server.PERMS);
    expect(COLLECTION_PERM).toEqual(server.COLLECTION_PERM);
    expect(DEFAULT_ROLES).toEqual(server.DEFAULT_ROLES);
    for (const p of PERMS) expect(PERM_INFO[p].label).toBe(server.PERM_LABEL[p]);
  });

  afterEach(() => { setRoles(null); server.setRoles([]); });
  const u = (role: User['role']): User => ({ id: role, username: role, displayName: role, role, active: true, mustChangePassword: false });

  it('rol yetkileri', () => {
    expect(canUser(u('admin'), 'users')).toBe(true);
    expect(canUser(u('chef'), 'recipes')).toBe(true);
    expect(canUser(u('chef'), 'menus')).toBe(false);
    expect(canUser(u('purchasing'), 'ingredients')).toBe(true);
    expect(canUser(u('purchasing'), 'recipes')).toBe(false);
    expect(canUser(u('cashier'), 'orders')).toBe(true);
    expect(canUser(u('cashier'), 'ordersDelete')).toBe(false);
    for (const p of PERMS) expect(canUser(u('viewer'), p)).toBe(p === 'reports');
    expect(canUser(u('cashier'), 'reports')).toBe(false);
    expect(canUser(null, 'orders')).toBe(false);
  });

  it('sayfa erişimi', () => {
    expect(pageAllowed(u('cashier'), '/satis-girisi')).toBe(true);
    expect(pageAllowed(u('cashier'), '/')).toBe(false);
    expect(pageAllowed(u('cashier'), '/menuler/m1')).toBe(false);
    expect(pageAllowed(u('viewer'), '/menuler/m1')).toBe(true);
    expect(pageAllowed(u('viewer'), '/kullanicilar')).toBe(false);
    expect(pageAllowed(u('chef'), '/ayarlar')).toBe(false);
    expect(pageAllowed(u('admin'), '/degisiklik-gecmisi')).toBe(true);
  });

  it('yönetici rol yetkilerini değiştirebilir ve yeni rol ekleyebilir', () => {
    const custom: RoleDef = { id: 'r_vardiya', label: 'Vardiya sorumlusu', description: '', perms: ['reports', 'stock', 'orders', 'ordersDelete'], builtin: false, customized: false };
    const chef = { ...getRole('chef')!, perms: ['reports', 'recipes', 'menus'] as RoleDef['perms'], customized: true };
    setRoles([...roleList().map((r) => (r.id === 'chef' ? chef : r)), custom]);
    expect(canUser(u('chef'), 'menus')).toBe(true);
    expect(canUser(u('r_vardiya'), 'ordersDelete')).toBe(true);
    expect(canUser(u('r_vardiya'), 'recipes')).toBe(false);
    expect(canUser(u('silinmis'), 'reports')).toBe(false);
    // raporları göremeyen rol kasa gibi davranır
    setRoles(roleList().map((r) => (r.id === 'viewer' ? { ...r, perms: ['orders'] } : r)));
    expect(pageAllowed(u('viewer'), '/')).toBe(false);
    expect(homeFor(u('viewer'))).toBe('/satis-girisi');
    // kasaya rapor yetkisi verilirse tüm sayfaları görür
    setRoles(roleList().map((r) => (r.id === 'cashier' ? { ...r, perms: ['reports', 'orders'] } : r)));
    expect(pageAllowed(u('cashier'), '/menuler/m1')).toBe(true);
  });

  it('sunucu: kayıtlar varsayılanları değiştirir, yönetici her zaman tam yetkili', () => {
    server.setRoles([
      { id: 'admin', label: 'Yönetici', perms: [] },
      { id: 'chef', label: 'Mutfak şefi', perms: ['recipes', 'bilinmeyen'] },
      { id: 'r_x', label: 'Özel', description: 'd', perms: ['orders'] },
    ]);
    expect(server.can({ role: 'admin' }, 'users')).toBe(true);
    expect(server.can({ role: 'chef' }, 'reports')).toBe(false);
    expect(server.getRole('chef')).toMatchObject({ label: 'Mutfak şefi', perms: ['recipes'], builtin: true, customized: true });
    expect(server.getRole('r_x')).toMatchObject({ builtin: false, perms: ['orders'] });
    expect(server.isRole('r_x')).toBe(true);
    server.setRoles([]);
    expect(server.isRole('r_x')).toBe(false);
    expect(server.can({ role: 'chef' }, 'reports')).toBe(true);
  });

  it('şube bazında rol: şubeye özel rol varsayılanın yerine geçer, yönetici her yerde yönetici', () => {
    const user: User = { ...u('viewer'), branchRoles: { beykoz: 'chef' } };
    expect(canUser(user, 'recipes', 'beykoz')).toBe(true);
    expect(canUser(user, 'recipes', 'main')).toBe(false);
    expect(effectiveRole(user, 'main')).toBe('viewer');
    // yönetici şubeye özel verilemez; geçersiz rol varsayılana düşer
    expect(effectiveRole({ ...user, branchRoles: { x: 'admin', y: 'yok' } }, 'x')).toBe('viewer');
    expect(effectiveRole({ ...user, branchRoles: { x: 'admin', y: 'yok' } }, 'y')).toBe('viewer');
    expect(effectiveRole({ ...u('admin'), branchRoles: { beykoz: 'viewer' } }, 'beykoz')).toBe('admin');
    // sunucu aynı sonucu verir
    expect(server.effectiveRole(user, 'beykoz')).toBe('chef');
    expect(server.canIn({ ...user, branches: ['main'] }, 'recipes', 'beykoz')).toBe(false);
  });

  it('menü düzenleme menünün şubesindeki role göre', () => {
    const user: User = { ...u('viewer'), branchRoles: { beykoz: 'r_m' } };
    setRoles([...roleList(), { id: 'r_m', label: 'Menü', description: '', perms: ['reports', 'menus'], builtin: false, customized: false }]);
    const branches = [{ id: 'main', menuId: 'm1' }, { id: 'beykoz', menuId: 'mb' }];
    expect(canEditMenu(user, 'mb', branches)).toBe(true);
    expect(canEditMenu(user, 'm1', branches)).toBe(false);
    expect(canEditMenu({ ...user, branches: ['main'] }, 'mb', branches)).toBe(false); // şubeye erişimi yok
  });
});
