import { describe, expect, it } from 'vitest';
import { COLLECTION_PERM, PERMS, ROLES, canUser, pageAllowed, type User } from './perms';
// @ts-expect-error JS modülü
import * as server from '../../server/perms.js';

describe('yetki tablosu', () => {
  it('arayüz ve sunucu aynı yetki tablosunu kullanır', () => {
    expect(PERMS).toEqual(server.PERMS);
    expect(COLLECTION_PERM).toEqual(server.COLLECTION_PERM);
    for (const [role, r] of Object.entries(ROLES)) {
      expect(r.perms).toEqual(server.ROLES[role].perms);
      expect(r.label).toBe(server.ROLES[role].label);
    }
    expect(Object.keys(ROLES).sort()).toEqual(Object.keys(server.ROLES).sort());
  });

  const u = (role: User['role']): User => ({ id: role, username: role, displayName: role, role, active: true, mustChangePassword: false });

  it('rol yetkileri', () => {
    expect(canUser(u('admin'), 'users')).toBe(true);
    expect(canUser(u('chef'), 'recipes')).toBe(true);
    expect(canUser(u('chef'), 'menus')).toBe(false);
    expect(canUser(u('purchasing'), 'ingredients')).toBe(true);
    expect(canUser(u('purchasing'), 'recipes')).toBe(false);
    expect(canUser(u('cashier'), 'orders')).toBe(true);
    expect(canUser(u('cashier'), 'ordersDelete')).toBe(false);
    for (const p of PERMS) expect(canUser(u('viewer'), p)).toBe(false);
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
});
