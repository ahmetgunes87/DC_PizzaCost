/** Roller ve yetkiler — sunucudaki server/perms.js ile aynı olmalı (perms.test.ts doğrular). */
export type Perm = 'reports' | 'ingredients' | 'recipes' | 'menus' | 'suppliers' | 'stock' | 'orders' | 'ordersDelete' | 'settings' | 'data' | 'users';
/** Varsayılan roller; yönetici bunlara ek rol tanımlayabilir */
export type BuiltinRole = 'admin' | 'chef' | 'purchasing' | 'cashier' | 'viewer';
export type Role = string;

export const PERMS: Perm[] = ['reports', 'ingredients', 'recipes', 'menus', 'suppliers', 'stock', 'orders', 'ordersDelete', 'settings', 'data', 'users'];
export const ADMIN = 'admin';

/** Rol düzenleme ekranındaki yetki adları ve açıklamaları */
export const PERM_INFO: Record<Perm, { label: string; hint: string; group: string }> = {
  reports: { label: 'Maliyet ve raporları görme', hint: 'Kapalıysa yalnızca Satış Girişi ve POS Aktarımı sayfaları açılır', group: 'Görüntüleme' },
  ingredients: { label: 'Hammaddeler', hint: 'Hammadde kayıtları ve fiyatları, fiyat simülasyonunu hammaddeye uygulama', group: 'Düzenleme' },
  recipes: { label: 'Reçeteler', hint: 'Ürün ve ara reçeteler (aktif/pasif, menüde göster dahil)', group: 'Düzenleme' },
  menus: { label: 'Menü fiyatları', hint: 'Menü fiyatları, kategoriler, topping fiyatları', group: 'Düzenleme' },
  suppliers: { label: 'Tedarikçiler', hint: 'Tedarikçiler ve fiyat karşılaştırma', group: 'Düzenleme' },
  stock: { label: 'Stok', hint: 'Mal girişi, sayım, fire, transfer, satın alma siparişleri', group: 'Düzenleme' },
  orders: { label: 'Satış girişi', hint: 'Satış girişi ve POS aktarımı yapma', group: 'Satış' },
  ordersDelete: { label: 'Satış girişini silme', hint: 'Silinen satışın stoğu geri alınır', group: 'Satış' },
  settings: { label: 'Ayarlar', hint: 'Ayarlar, şubeler, senaryolar, satış adetleri, veri kontrol kayıtları', group: 'Yönetim' },
  data: { label: 'Yedekleme', hint: 'Yedek alma, yedekten geri yükleme, sıfırlama', group: 'Yönetim' },
  users: { label: 'Kullanıcı yönetimi', hint: 'Kullanıcı ekleme, rol verme, şifre sıfırlama, değişiklik geçmişi', group: 'Yönetim' },
};

export interface RoleDef {
  id: Role;
  label: string;
  description: string;
  perms: Perm[];
  /** Varsayılan rol (silinemez, varsayılana döndürülebilir) */
  builtin: boolean;
  /** Varsayılan rolün yetkileri değiştirilmiş */
  customized: boolean;
}

export const DEFAULT_ROLES: Record<BuiltinRole, { label: string; description: string; perms: Perm[] }> = {
  admin: { label: 'Yönetici', description: 'Her şey: fiyat onayı, kullanıcılar, roller, ayarlar, yedekleme', perms: PERMS },
  chef: { label: 'Şef', description: 'Ürün ve ara reçeteler (aktif/pasif, menüde göster dahil)', perms: ['reports', 'recipes'] },
  purchasing: { label: 'Satın alma', description: 'Hammadde fiyatları, tedarikçiler, mal girişi, sayım, fire', perms: ['reports', 'ingredients', 'suppliers', 'stock'] },
  cashier: { label: 'Kasa / Servis', description: 'Yalnızca satış girişi', perms: ['orders'] },
  viewer: { label: 'İzleyici', description: 'Her şeyi görür, hiçbir şeyi değiştiremez', perms: ['reports'] },
};

const defaults = (): RoleDef[] => Object.entries(DEFAULT_ROLES).map(([id, r]) => ({ id, ...r, perms: [...r.perms], builtin: true, customized: false }));
let roles: RoleDef[] = defaults();

/** Sunucudan gelen rol tanımlarını uygular (giriş durumu her yenilendiğinde) */
export function setRoles(list: RoleDef[] | null | undefined) {
  roles = Array.isArray(list) && list.length ? list.map((r) => ({ ...r, perms: PERMS.filter((p) => r.perms?.includes(p)) })) : defaults();
}
export const roleList = () => roles;
export const getRole = (id: Role | null | undefined) => roles.find((r) => r.id === id) ?? null;
export const roleLabel = (id: Role | null | undefined) => getRole(id)?.label ?? String(id ?? '');

export const COLLECTION_PERM: Record<string, Perm> = {
  ingredients: 'ingredients',
  subRecipes: 'recipes',
  products: 'recipes',
  menus: 'menus',
  toppings: 'menus',
  suppliers: 'suppliers',
  supplierItems: 'suppliers',
  scenarios: 'settings',
  settings: 'settings',
  sales: 'settings',
  importIssues: 'settings',
};

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  mustChangePassword: boolean;
  createdAt?: string | null;
  lastLoginAt?: string | null;
  /** Erişebildiği şubeler; null = tümü */
  branches?: string[] | null;
  /** Şubeye özel roller { şubeId: rolId }; olmayan şubede varsayılan rol (role) geçerli */
  branchRoles?: Record<string, Role>;
}

// seçili şube (branch.ts günceller): yetkiler bu şubedeki role göre hesaplanır
let currentBranch = '';
export const setCurrentBranch = (b: string) => { currentBranch = b; };

/** Kullanıcının şubedeki rolü: yönetici her yerde yönetici; şubeye özel rol varsa o, yoksa varsayılan rol */
export function effectiveRole(user: User | null | undefined, branch: string = currentBranch): Role | null {
  if (!user) return null;
  if (user.role === ADMIN) return ADMIN;
  const r = branch ? user.branchRoles?.[branch] : undefined;
  return r && r !== ADMIN && getRole(r) ? r : user.role;
}

export const canUser = (user: User | null | undefined, perm: Perm, branch?: string) => !!user && !!getRole(effectiveRole(user, branch))?.perms.includes(perm);

/**
 * Menü düzenleme: menü bir şubeye bağlıysa o şubedeki role göre (seçili şubeden bağımsız),
 * bağlı değilse seçili şubedeki role göre. Sunucudaki kontrolle aynıdır.
 */
export function canEditMenu(user: User | null | undefined, menuId: string, branches: { id: string; menuId: string | null }[], perm: Perm = 'menus') {
  if (!user) return false;
  const owners = branches.filter((b) => b.menuId === menuId).map((b) => b.id);
  if (!owners.length) return canUser(user, perm);
  return owners.some((b) => (!user.branches?.length || user.branches.includes(b)) && canUser(user, perm, b));
}

/** Rolün göremeyeceği sayfalar (diğer sayfalar herkes için açık, düzenleme yetkiye bağlı) */
export function pageAllowed(user: User | null | undefined, path: string) {
  if (!user) return false;
  // raporları göremeyen roller (ör. Kasa) yalnızca satış sayfalarını görür
  if (!canUser(user, 'reports')) return path.startsWith('/satis-girisi') || path.startsWith('/pos-aktarim');
  if (path.startsWith('/kullanicilar') || path.startsWith('/degisiklik-gecmisi')) return canUser(user, 'users');
  if (path.startsWith('/ayarlar')) return canUser(user, 'settings') || canUser(user, 'data');
  return true;
}

export const homeFor = (user: User | null | undefined) => (user && !canUser(user, 'reports') ? '/satis-girisi' : '/');
