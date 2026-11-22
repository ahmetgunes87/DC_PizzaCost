/**
 * Roller ve yetkiler. Arayüzdeki karşılığı: src/lib/perms.ts (testlerle eşitliği doğrulanır).
 *
 * Yetkiler:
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
 */
export const PERMS = ['ingredients', 'recipes', 'menus', 'suppliers', 'stock', 'orders', 'ordersDelete', 'settings', 'data', 'users'];

export const ROLES = {
  admin: { label: 'Yönetici', perms: PERMS },
  chef: { label: 'Şef', perms: ['recipes'] },
  purchasing: { label: 'Satın alma', perms: ['ingredients', 'suppliers', 'stock'] },
  cashier: { label: 'Kasa / Servis', perms: ['orders'] },
  viewer: { label: 'İzleyici', perms: [] },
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

export const isRole = (r) => Object.prototype.hasOwnProperty.call(ROLES, r);
export const can = (user, perm) => !!user && isRole(user.role) && ROLES[user.role].perms.includes(perm);
