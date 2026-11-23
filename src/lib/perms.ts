/** Roller ve yetkiler — sunucudaki server/perms.js ile aynı olmalı (perms.test.ts doğrular). */
export type Perm = 'ingredients' | 'recipes' | 'menus' | 'suppliers' | 'stock' | 'orders' | 'ordersDelete' | 'settings' | 'data' | 'users';
export type Role = 'admin' | 'chef' | 'purchasing' | 'cashier' | 'viewer';

export const PERMS: Perm[] = ['ingredients', 'recipes', 'menus', 'suppliers', 'stock', 'orders', 'ordersDelete', 'settings', 'data', 'users'];

export const ROLES: Record<Role, { label: string; perms: Perm[]; description: string }> = {
  admin: { label: 'Yönetici', perms: PERMS, description: 'Her şey: fiyat onayı, kullanıcılar, ayarlar, yedekleme' },
  chef: { label: 'Şef', perms: ['recipes'], description: 'Ürün ve ara reçeteler (aktif/pasif, menüde göster dahil)' },
  purchasing: { label: 'Satın alma', perms: ['ingredients', 'suppliers', 'stock'], description: 'Hammadde fiyatları, tedarikçiler, mal girişi, sayım, fire' },
  cashier: { label: 'Kasa / Servis', perms: ['orders'], description: 'Yalnızca satış girişi' },
  viewer: { label: 'İzleyici', perms: [], description: 'Her şeyi görür, hiçbir şeyi değiştiremez' },
};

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
}

export const canUser = (user: User | null | undefined, perm: Perm) => !!user && !!ROLES[user.role] && ROLES[user.role].perms.includes(perm);

/** Rolün göremeyeceği sayfalar (diğer sayfalar herkes için açık, düzenleme yetkiye bağlı) */
export function pageAllowed(user: User | null | undefined, path: string) {
  if (!user) return false;
  if (user.role === 'cashier') return path.startsWith('/satis-girisi') || path.startsWith('/pos-aktarim');
  if (path.startsWith('/kullanicilar') || path.startsWith('/degisiklik-gecmisi')) return canUser(user, 'users');
  if (path.startsWith('/ayarlar')) return canUser(user, 'settings') || canUser(user, 'data');
  return true;
}

export const homeFor = (user: User | null | undefined) => (user?.role === 'cashier' ? '/satis-girisi' : '/');
