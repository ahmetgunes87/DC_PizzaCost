/**
 * Roller ve yetkiler. Arayüzdeki karşılığı: src/lib/perms.ts (testlerle eşitliği doğrulanır).
 *
 * Yetkiler:
 *  reports      maliyet, menü ve raporları görme (kapalıysa yalnızca Satış Girişi ve POS Aktarımı açılır)
 *  ingredients  hammadde kayıtları ve fiyatları
 *  recipes      ürün ve ara reçeteler (aktif/pasif, menüde göster dahil)
 *  menus        menü fiyatları, kategoriler, topping fiyatları
 *  suppliers    tedarikçiler ve fiyat karşılaştırma
 *  stock        mal girişi, sayım, fire
 *  orders       satış girişi yapma
 *  ordersDelete satış girişini silme (stok geri alınır)
 *  settings     ayarlar, senaryolar, menü mühendisliği adetleri, veri kontrol kayıtları
 *  data         yedek alma / geri yükleme / sıfırlama
 *  users        kullanıcı yönetimi ve değişiklik geçmişi
 *
 * Varsayılan roller aşağıdadır; yönetici bunların yetkilerini değiştirebilir ve yeni rol ekleyebilir
 * (Roles tablosu, server/roles.js). Yönetici (admin) rolü her zaman tüm yetkilere sahiptir ve değiştirilemez.
 */
export const PERMS = ['reports', 'ingredients', 'recipes', 'menus', 'suppliers', 'stock', 'orders', 'ordersDelete', 'settings', 'data', 'users'];

export const ADMIN = 'admin';

/** Değişiklik geçmişinde gösterilen yetki adları (arayüzdeki PERM_INFO etiketleriyle aynı) */
export const PERM_LABEL = {
  reports: 'Maliyet ve raporları görme', ingredients: 'Hammaddeler', recipes: 'Reçeteler', menus: 'Menü fiyatları', suppliers: 'Tedarikçiler', stock: 'Stok',
  orders: 'Satış girişi', ordersDelete: 'Satış girişini silme', settings: 'Ayarlar', data: 'Yedekleme', users: 'Kullanıcı yönetimi',
};

export const DEFAULT_ROLES = {
  admin: { label: 'Yönetici', description: 'Her şey: fiyat onayı, kullanıcılar, roller, ayarlar, yedekleme', perms: PERMS },
  chef: { label: 'Şef', description: 'Ürün ve ara reçeteler (aktif/pasif, menüde göster dahil)', perms: ['reports', 'recipes'] },
  purchasing: { label: 'Satın alma', description: 'Hammadde fiyatları, tedarikçiler, mal girişi, sayım, fire', perms: ['reports', 'ingredients', 'suppliers', 'stock'] },
  cashier: { label: 'Kasa / Servis', description: 'Yalnızca satış girişi', perms: ['orders'] },
  viewer: { label: 'İzleyici', description: 'Her şeyi görür, hiçbir şeyi değiştiremez', perms: ['reports'] },
};

/** Kayıt koleksiyonu / tekil belge → gereken yetki */
export const COLLECTION_PERM = {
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

/** Geçerli yetki listesi: bilinmeyenler atılır, sıra PERMS ile aynı */
export const cleanPerms = (perms) => PERMS.filter((p) => Array.isArray(perms) && perms.includes(p));

const defaults = () => Object.fromEntries(Object.entries(DEFAULT_ROLES).map(([id, r]) => [id, { ...r, perms: [...r.perms], builtin: true, customized: false }]));
let roles = defaults();

/**
 * Veritabanındaki rol kayıtlarını uygular: varsayılan rolün kaydı varsa onu değiştirir, yoksa yeni rol ekler.
 * Yönetici rolünün yetkileri her zaman tümüdür.
 */
export function setRoles(rows = []) {
  const next = defaults();
  for (const r of rows) {
    if (!r?.id) continue;
    const base = next[r.id];
    next[r.id] = {
      label: String(r.label || base?.label || r.id),
      description: String(r.description ?? base?.description ?? ''),
      perms: r.id === ADMIN ? [...PERMS] : cleanPerms(r.perms),
      builtin: !!base,
      customized: !!base,
    };
  }
  roles = next;
}

export const isRole = (r) => typeof r === 'string' && Object.prototype.hasOwnProperty.call(roles, r);
export const getRole = (id) => (isRole(id) ? roles[id] : null);
export const roleLabel = (id) => getRole(id)?.label ?? String(id ?? '');
export const listRoles = () => Object.entries(roles).map(([id, r]) => ({ id, ...r, perms: [...r.perms] }));
/**
 * Kullanıcının bir şubedeki rolü: yönetici her şubede yöneticidir; şubeye özel rol tanımlıysa o,
 * yoksa kullanıcının varsayılan rolü.
 */
export function effectiveRole(user, branch) {
  if (!user) return null;
  const base = user.baseRole ?? user.role;
  if (base === ADMIN) return ADMIN;
  const r = branch ? user.branchRoles?.[branch] : undefined;
  return r && isRole(r) && r !== ADMIN ? r : base;
}
/** Kullanıcı bu şubeye erişebilir mi (şube listesi boşsa tümüne) */
export const branchAllowed = (user, branch) => !!user && (!user.branches?.length || user.branches.includes(branch));
export const canIn = (user, perm, branch) => branchAllowed(user, branch) && can({ role: effectiveRole(user, branch) }, perm);
export const can = (user, perm) => !!user && isRole(user.role) && roles[user.role].perms.includes(perm);
