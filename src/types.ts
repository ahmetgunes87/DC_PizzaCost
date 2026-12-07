export type Unit = 'g' | 'ml' | 'adet' | 'bağ' | 'cl' | 'porsiyon' | 'kg' | 'lt';

export interface PricePoint {
  date: string; // ISO yyyy-mm-dd
  price: number; // KDV hariç paket fiyatı
  note?: string;
}

export interface Ingredient {
  id: string;
  name: string;
  group: string;
  unit: Unit;
  /** Bir paketteki birim miktarı (ör. 25 kg un → 25000 g) */
  packageSize: number;
  /** KDV hariç paket alış fiyatı */
  packagePrice: number;
  vatPct: number;
  /** Fire / ek pay yüzdesi (ör. %10 → paket fiyatı ×1,10) */
  wastePct: number;
  supplier: string;
  notes: string;
  updatedAt: string;
  priceHistory: PricePoint[];
  /** Minimum stok seviyesi (temel birimde). Altına düşünce uyarı verilir. */
  /** Seçili şubenin minimum stoğu (sunucuda şube bazında tutulur; bkz. lib/branchStock) */
  minStock?: number | null;
  /** İçerdiği alerjenler (ALLERGENS kodları). Tanımsız = bilgi girilmemiş, [] = alerjen yok */
  allergens?: string[] | null;
  /** 100 g / 100 ml (sayılan birimlerde 1 birim) başına besin değeri */
  nutrition?: Nutrition | null;
  /** Ürün barkodları (EAN/UPC veya tedarikçi kodu) */
  barcodes?: string[];
}

export interface Nutrition {
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
}

export type LineType = 'ingredient' | 'sub' | 'product' | 'fixed';

export interface RecipeLine {
  id: string;
  type: LineType;
  refId?: string;
  /** Satırda görünen ad (Excel'deki satır adı / not) */
  label: string;
  qty: number;
  /** Kullanılabilir oran. 100 = fire yok, 90 = %10 fire (maliyet /0,9) */
  yieldPct: number;
  /** type=fixed için sabit tutar */
  amount?: number;
}

export interface SubRecipe {
  id: string;
  name: string;
  /** Reçeteden çıkan toplam miktar */
  yieldQty: number;
  yieldUnit: Unit;
  /** Birim maliyete uygulanan ek katsayı (ör. pişirme/enerji payı ×1,35) */
  costFactor: number;
  lines: RecipeLine[];
  notes: string;
  imageUrl?: string;
  card?: RecipeCard | null;
  /** Hazırlık stoğunda takip edilir: üretim kaydıyla stoğa girer, satışta bu stoktan düşer */
  stockTracked?: boolean;
  /** Stokta takipte hammaddelerin ne zaman düşeceği: üretimde (varsayılan) veya satışta (satılan miktar oranında) */
  deductAt?: 'production' | 'sale';
}

/** Reçete kartı: mutfak için hazırlanış bilgisi ve menü açıklaması */
export interface RecipeCard {
  steps: { id: string; text: string; imageUrl?: string }[];
  prepMinutes: number | null;
  cookMinutes: number | null;
  serviceNote: string;
  /** Menüde (QR) görünen kısa açıklama */
  description: string;
  nameEn?: string;
  descriptionEn?: string;
}

export interface Product {
  id: string;
  name: string;
  lines: RecipeLine[];
  /** Reçete kaç porsiyon çıkarıyor (toplam maliyet / porsiyon) */
  portions: number;
  notes: string;
  imageUrl?: string;
  /** Pasif ürün: menüde görünmez, analiz ve maliyet özetlerine dahil edilmez */
  archived?: boolean;
  /** @deprecated Eski sürüm: ürünü tüm menülerde gizlerdi. Artık MenuItem.hidden kullanılır; sunucu ilk açılışta dönüştürür. */
  hideInMenu?: boolean;
  card?: RecipeCard | null;
}

export interface MenuItem {
  productId: string;
  price: number | null;
  oldPrice: number | null;
  /** Bu menüde gizli (yeri ve fiyatı korunur). Gizleme menüye — dolayısıyla şubeye — özeldir. */
  hidden?: boolean;
}

export interface MenuCategory {
  id: string;
  name: string;
  items: MenuItem[];
}

export interface Menu {
  id: string;
  name: string;
  categories: MenuCategory[];
}

export interface Topping {
  id: string;
  name: string;
  line: RecipeLine;
  price: number | null;
}

export interface Supplier {
  id: string;
  name: string;
  phone?: string;
  notes?: string;
  /** Tedarik süresi (sipariş → teslim, gün) */
  leadDays?: number;
}

export interface SupplierItem {
  id: string;
  name: string;
  ingredientId: string | null;
  prices: Record<string, number>;
  date: string;
}

export interface Settings {
  recommendedMultiplier: number;
  toppingMultiplier: number;
  targetFoodCostPct: number;
  warningFoodCostPct: number;
  currency: string;
  defaultVatPct: number;
  salesVatPct: number;
  /** Satış fiyatları KDV dahil mi girildi? Dahilse food cost net fiyat üzerinden hesaplanır. */
  priceIncludesVat: boolean;
  roundTo: number;
  businessName: string;
  /** Sipariş önerisi: kaç günlük ihtiyaç sipariş edilsin */
  orderCoverDays?: number;
  /** Sipariş önerisi: tüketim hızı kaç günlük ortalamadan (7 | 14 | 28) */
  orderAvgDays?: 7 | 14 | 28;
  /** Alarm: hammadde paket fiyatı bu yüzde ve üzeri artınca (0 = kapalı) */
  alertPriceIncreasePct?: number;
  /** Alarm: ürün food cost'u uyarı eşiğini aşınca */
  alertFoodCost?: boolean;
  /** Alarm: hammadde minimum stoğun altına inince */
  alertLowStock?: boolean;
  /** Alarm: sayımda açıklanamayan kayıp teorik tüketimin bu yüzdesini aşınca (0 = kapalı) */
  alertVariancePct?: number;
  /** Sipariş önerisi: emniyet stoğu (gün) — beklenmedik tüketim / gecikme payı */
  orderSafetyDays?: number;
  /** Tedarikçide tanımlı değilse varsayılan tedarik süresi (gün) */
  defaultLeadDays?: number;
  /** Herkese açık dijital (QR) menü */
  qrMenu?: QrMenuSettings;
  /** Menü kategorisi adına göre hedef food cost % (ör. İçecekler: 20) */
  categoryTargets?: Record<string, number>;
  /** Menü kategorisi adına göre tavsiye fiyat çarpanı (ör. İçecekler: 4); yoksa recommendedMultiplier */
  categoryMultipliers?: Record<string, number>;
  /** Asistan: modele gönderilecek veri türleri ve haftalık rapor */
  assistant?: { sales: boolean; prices: boolean; stock: boolean; weeklyReport: boolean };
}

export interface QrMenuSettings {
  enabled: boolean;
  /** Bağlantıdaki gizli anahtar; değiştirilince eski QR kodları çalışmaz */
  token: string;
  /** Gösterilecek menüler (boş = hepsi) */
  menuIds: string[];
  title: string;
  color: string;
  logoUrl?: string;
  showImages?: boolean;
  showAllergens?: boolean;
  showCalories?: boolean;
  english?: boolean;
  footer?: string;
  footerEn?: string;
}

export type PoStatus = 'draft' | 'ordered' | 'received' | 'cancelled';
export interface PurchaseOrderItem {
  ingredientId: string;
  name: string;
  packages: number;
  /** Temel birimde paket boyutu (sipariş anındaki) */
  packageSize: number;
  /** KDV hariç paket fiyatı */
  packagePrice: number | null;
  /** Teslim alınan miktar (temel birimde) */
  receivedQty?: number | null;
  note?: string;
}
export interface PurchaseOrder {
  id: string;
  number: number;
  supplierId: string | null;
  supplierName: string;
  status: PoStatus;
  orderDate: string | null;
  expectedDate: string | null;
  receivedDate: string | null;
  note: string;
  createdBy: string;
  createdAt: string;
  items: PurchaseOrderItem[];
}
export interface UsageRow { ingredientId: string; d7: number; d14: number; d28: number; firstUse: string | null }

export interface ImportIssue {
  level: 'error' | 'warning' | 'info' | 'fixed';
  area: string;
  item: string;
  message: string;
}

/** menuId -> productId -> aylık satış adedi */
export type SalesData = Record<string, Record<string, number>>;

export interface Scenario {
  id: string;
  name: string;
  createdAt: string;
  changes: { ingredientId: string; pct: number }[];
  /** Varsa satış fiyatı senaryosudur (changes boş kalır) */
  price?: PriceScenario;
}

/** Ürün fiyatı zammı senaryosu: kurallar, elle fiyatlar ve adet varsayımı */
export interface PriceScenario {
  menuId: string;
  rules: { kind: 'all' | 'category' | 'product'; ref: string; pct: number }[];
  /** productId → elle girilen yeni fiyat */
  overrides: Record<string, number>;
  volumePct: number;
}

export interface AppData {
  version: number;
  meta: { source: string; importedAt: string };
  settings: Settings;
  ingredients: Ingredient[];
  subRecipes: SubRecipe[];
  products: Product[];
  menus: Menu[];
  toppings: Topping[];
  suppliers: Supplier[];
  supplierItems: SupplierItem[];
  sales: SalesData;
  importIssues: ImportIssue[];
  scenarios?: Scenario[];
}

// ------------------------------------------------------------------- stok
export type MoveType = 'sale' | 'purchase' | 'count' | 'waste' | 'adjust' | 'prep' | 'transfer';

export interface StockRow {
  ingredientId: string;
  /** Temel birimde mevcut stok (g/ml/adet) */
  qty: number;
  lastMove: string;
  soldQty: number;
  purchasedQty: number;
}

/** Dönem varyansı (temel birimde): /api/stock/variance */
export interface VarianceRow {
  ingredientId: string;
  opening: number;
  closing: number;
  purchased: number;
  adjusted: number;
  /** Teorik tüketim (satışlardan reçeteyle) */
  sold: number;
  /** Kayıtlı fire */
  wasted: number;
  /** Sayım farklarından çıkan açıklanamayan kayıp (+ kayıp, − fazla) */
  unexplained: number;
  /** Dönem içinde sayıldı mı */
  counted: boolean;
  /** Açılıştan önce hiç sayılmış mı */
  countedBefore: boolean;
  lastCount: string | null;
}

export interface StockMovement {
  id: string;
  date: string;
  type: MoveType;
  ingredientId: string;
  qty: number;
  unitPrice: number | null;
  orderId: string | null;
  note: string;
  /** Faturadan oluşan girişlerde fatura kaydı */
  invoiceId?: string | null;
  /** Mal girişinde tedarikçi ve fatura bilgisi */
  supplierId?: string | null;
  invoiceNo?: string | null;
  invoiceDate?: string | null;
  /** Ürün bazlı firede: hangi üründen kaç adet; aynı kaydın hareketleri aynı batchId'yi taşır */
  productId?: string | null;
  productQty?: number | null;
  batchId?: string | null;
}

export interface InvoiceRecord {
  id: string; invoiceNo: string; date: string; supplierName: string; subtotal: number | null; total: number | null;
  fileName: string; mimeType: string; size: number; source: 'xml' | 'pdf' | 'ai' | 'manual'; createdBy: string; createdAt: string; movements: number;
}

export interface SalesOrderItem {
  productId: string;
  productName: string;
  qty: number;
  unitCost: number | null;
  /** Gerçekleşen birim satış fiyatı (POS'tan gelen tutar / adet) */
  unitPrice: number | null;
  /** Menüdeki liste fiyatı (POS aktarımında; indirim hesabı için) */
  listPrice?: number | null;
  /** Toplam indirim (₺) */
  discount?: number | null;
  /** İkram edilen adet (tutarı 0 olan satırlar) */
  compQty?: number | null;
}

export interface PosMapping { posKey: string; posName: string; productId: string | null; ignored: boolean; updatedAt?: string; updatedBy?: string }
export interface PosTemplate { id: string; name: string; config: PosTemplateConfig; updatedAt?: string }
export type PosField = 'name' | 'qty' | 'amount' | 'unitPrice' | 'discount' | 'date';
export interface PosTemplateConfig {
  /** Başlık satırındaki sütun adları (şablonun hangi dosyaya uyduğunu bulmak için) */
  headers: string[];
  /** alan → başlık adı */
  columns: Partial<Record<PosField, string>>;
}

export interface SalesOrder {
  id: string;
  date: string;
  note: string;
  createdAt?: string;
  source?: 'manual' | 'pos';
  sourceRef?: string;
  items: SalesOrderItem[];
  consumption: { ingredientId: string; qty: number }[];
  /** Stokta takip edilen ara reçetelerden düşülen (çıkış biriminde) */
  subConsumption?: { subRecipeId: string; qty: number }[];
}
