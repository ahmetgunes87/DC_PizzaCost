import { SCHEMA, T, getPool, tableName } from './db.js';

/**
 * Şema ve tablolar. Tüm ifadeler tekrar çalıştırılabilir (idempotent):
 * yalnızca eksik olanlar oluşturulur, mevcut veriye dokunulmaz.
 */
const tables = [
  ['Settings', `
    [Key]        NVARCHAR(100) NOT NULL PRIMARY KEY,
    [Value]      NVARCHAR(MAX) NULL`],

  ['Ingredients', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    GroupName    NVARCHAR(100) NOT NULL DEFAULT N'Diğer',
    Unit         NVARCHAR(20)  NOT NULL DEFAULT N'g',
    PackageSize  DECIMAL(19,6) NOT NULL DEFAULT 1000,
    PackagePrice DECIMAL(19,6) NOT NULL DEFAULT 0,
    VatPct       DECIMAL(9,4)  NOT NULL DEFAULT 0,
    WastePct     DECIMAL(9,4)  NOT NULL DEFAULT 0,
    Supplier     NVARCHAR(200) NULL,
    Notes        NVARCHAR(MAX) NULL,
    UpdatedAt    DATE          NULL,
    ModifiedAt   DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  ['IngredientPrices', `
    RowId        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    IngredientId NVARCHAR(64)  NOT NULL REFERENCES ${T('Ingredients')}(Id) ON DELETE CASCADE,
    PriceDate    DATE          NOT NULL,
    Price        DECIMAL(19,6) NOT NULL,
    Note         NVARCHAR(500) NULL`],

  ['SubRecipes', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    YieldQty     DECIMAL(19,6) NOT NULL DEFAULT 1,
    YieldUnit    NVARCHAR(20)  NOT NULL DEFAULT N'g',
    CostFactor   DECIMAL(19,6) NOT NULL DEFAULT 1,
    Notes        NVARCHAR(MAX) NULL,
    ModifiedAt   DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  ['Products', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    Portions     DECIMAL(19,6) NOT NULL DEFAULT 1,
    Notes        NVARCHAR(MAX) NULL,
    ImageUrl     NVARCHAR(1000) NULL,
    Archived     BIT           NOT NULL DEFAULT 0,
    ModifiedAt   DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Ürün, ara reçete ve topping satırları. RefId; hammadde, ara reçete veya ürün Id'si olabilir.
  ['RecipeLines', `
    RowId        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OwnerType    NVARCHAR(10)  NOT NULL,   -- product | sub | topping
    OwnerId      NVARCHAR(64)  NOT NULL,
    SortOrder    INT           NOT NULL,
    LineId       NVARCHAR(64)  NOT NULL,
    LineType     NVARCHAR(12)  NOT NULL,   -- ingredient | sub | product | fixed
    RefId        NVARCHAR(64)  NULL,
    Label        NVARCHAR(200) NULL,
    Qty          DECIMAL(19,6) NOT NULL DEFAULT 0,
    YieldPct     DECIMAL(19,6) NOT NULL DEFAULT 100,
    Amount       DECIMAL(19,6) NULL`],

  ['Menus', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    SortOrder    INT           NOT NULL DEFAULT 0`],

  ['MenuCategories', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    MenuId       NVARCHAR(64)  NOT NULL REFERENCES ${T('Menus')}(Id) ON DELETE CASCADE,
    Name         NVARCHAR(200) NOT NULL,
    SortOrder    INT           NOT NULL DEFAULT 0`],

  ['MenuItems', `
    CategoryId   NVARCHAR(64)  NOT NULL REFERENCES ${T('MenuCategories')}(Id) ON DELETE CASCADE,
    ProductId    NVARCHAR(64)  NOT NULL REFERENCES ${T('Products')}(Id) ON DELETE CASCADE,
    SortOrder    INT           NOT NULL DEFAULT 0,
    Price        DECIMAL(19,4) NULL,
    OldPrice     DECIMAL(19,4) NULL,
    CONSTRAINT PK_${SCHEMA}_MenuItems PRIMARY KEY (CategoryId, ProductId)`],

  ['Toppings', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    Price        DECIMAL(19,4) NULL,
    SortOrder    INT           NOT NULL DEFAULT 0`],

  ['Suppliers', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    Phone        NVARCHAR(50)  NULL,
    Notes        NVARCHAR(MAX) NULL,
    SortOrder    INT           NOT NULL DEFAULT 0`],

  ['SupplierItems', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(300) NOT NULL,
    IngredientId NVARCHAR(64)  NULL REFERENCES ${T('Ingredients')}(Id) ON DELETE SET NULL,
    ItemDate     DATE          NULL,
    SortOrder    INT           NOT NULL DEFAULT 0`],

  ['SupplierPrices', `
    SupplierItemId NVARCHAR(64) NOT NULL REFERENCES ${T('SupplierItems')}(Id) ON DELETE CASCADE,
    SupplierId     NVARCHAR(64) NOT NULL REFERENCES ${T('Suppliers')}(Id) ON DELETE CASCADE,
    Price          DECIMAL(19,4) NOT NULL,
    CONSTRAINT PK_${SCHEMA}_SupplierPrices PRIMARY KEY (SupplierItemId, SupplierId)`],

  ['Sales', `
    MenuId       NVARCHAR(64)  NOT NULL REFERENCES ${T('Menus')}(Id) ON DELETE CASCADE,
    ProductId    NVARCHAR(64)  NOT NULL REFERENCES ${T('Products')}(Id) ON DELETE CASCADE,
    Qty          INT           NOT NULL,
    CONSTRAINT PK_${SCHEMA}_Sales PRIMARY KEY (MenuId, ProductId)`],

  ['Scenarios', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    CreatedAt    DATE          NOT NULL,
    ChangesJson  NVARCHAR(MAX) NOT NULL`],

  // Satış girişleri: bir tarihte satılan ürünler (stoktan düşüm kaynağı)
  ['SalesOrders', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    OrderDate    DATE          NOT NULL,
    Note         NVARCHAR(500) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Ürün silinse bile geçmiş satış korunur: ürün adı ve maliyeti anlık olarak saklanır (FK yok)
  ['SalesOrderItems', `
    RowId        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderId      NVARCHAR(64)  NOT NULL REFERENCES ${T('SalesOrders')}(Id) ON DELETE CASCADE,
    SortOrder    INT           NOT NULL,
    ProductId    NVARCHAR(64)  NOT NULL,
    ProductName  NVARCHAR(200) NOT NULL,
    Qty          DECIMAL(19,4) NOT NULL,
    UnitCost     DECIMAL(19,6) NULL,
    UnitPrice    DECIMAL(19,4) NULL`],

  // Stok hareketleri. Qty hammaddenin temel biriminde (g/ml/adet), girişte +, çıkışta -.
  ['StockMovements', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    MoveDate     DATE          NOT NULL,
    MoveType     NVARCHAR(12)  NOT NULL,   -- sale | purchase | count | waste | adjust | prep (ara reçete üretiminde kullanılan)
    IngredientId NVARCHAR(64)  NOT NULL REFERENCES ${T('Ingredients')}(Id) ON DELETE CASCADE,
    Qty          DECIMAL(19,6) NOT NULL,
    UnitPrice    DECIMAL(19,6) NULL,       -- alışta paket fiyatı
    OrderId      NVARCHAR(64)  NULL REFERENCES ${T('SalesOrders')}(Id) ON DELETE CASCADE,
    Note         NVARCHAR(500) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Ara reçete (hazırlık) stoğu: yalnızca "stokta takip et" işaretli ara reçeteler. Qty ara reçetenin çıkış biriminde.
  // production (+, üretim) · sale (−, satışta) · use (−, başka ara reçetenin üretiminde) · count (sayım farkı) · waste (−)
  ['SubStockMovements', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    MoveDate     DATE          NOT NULL,
    MoveType     NVARCHAR(12)  NOT NULL,
    SubRecipeId  NVARCHAR(64)  NOT NULL REFERENCES ${T('SubRecipes')}(Id) ON DELETE CASCADE,
    Qty          DECIMAL(19,6) NOT NULL,
    OrderId      NVARCHAR(64)  NULL REFERENCES ${T('SalesOrders')}(Id) ON DELETE CASCADE,
    BatchId      NVARCHAR(64)  NULL,
    Note         NVARCHAR(500) NULL,
    CreatedBy    NVARCHAR(200) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Şubeler: stok, satış, sayım, hazırlık, sipariş ve fatura şubeye aittir; reçeteler ve hammaddeler ortaktır
  ['Branches', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    MenuId       NVARCHAR(64)  NULL,
    Address      NVARCHAR(500) NULL,
    Active       BIT           NOT NULL DEFAULT 1,
    SortOrder    INT           NOT NULL DEFAULT 0,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Aylık hedefler (şube bazında): ciro, food cost %, satın alma bütçesi
  ['Budgets', `
    BranchId     NVARCHAR(64)  NOT NULL,
    Month        CHAR(7)       NOT NULL,   -- YYYY-AA
    Revenue      DECIMAL(19,2) NULL,
    FoodCostPct  DECIMAL(9,2)  NULL,
    Purchases    DECIMAL(19,2) NULL,
    UpdatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_${SCHEMA}_Budgets PRIMARY KEY (BranchId, Month)`],

  // Sayım şablonları: raf / bölge sırasına göre hammadde listesi (şube bazında)
  ['CountTemplates', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    BranchId     NVARCHAR(64)  NOT NULL,
    Name         NVARCHAR(200) NOT NULL,
    Items        NVARCHAR(MAX) NOT NULL,
    SortOrder    INT           NOT NULL DEFAULT 0,
    UpdatedBy    NVARCHAR(200) NULL,
    UpdatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Asistanın haftalık içgörü raporları (şube bazında)
  ['AssistantReports', `
    Id           INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    BranchId     NVARCHAR(64)  NOT NULL,
    At           DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    Text         NVARCHAR(MAX) NOT NULL,
    CreatedBy    NVARCHAR(200) NULL`],

  // PDF faturada tanınmayan tablo başlıkları için tedarikçiye özel sütun eşleştirmesi (yapay zekasız okuma)
  ['InvoicePdfTemplates', `
    SupplierKey  NVARCHAR(120) NOT NULL PRIMARY KEY,   -- vkn:<vergi no> veya ad:<tedarikçi adı>
    Name         NVARCHAR(200) NULL,
    Config       NVARCHAR(MAX) NOT NULL,
    UpdatedBy    NVARCHAR(200) NULL,
    UpdatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Şubeye özel stok ayarları (minimum stok). Yabancı anahtar yok: yedekten dönüş/sıfırlamada korunur;
  // silinmiş hammaddeye ait satır zararsızdır (arayüz bilinmeyen hammaddeyi yok sayar)
  ['BranchStock', `
    BranchId     NVARCHAR(64)  NOT NULL,
    IngredientId NVARCHAR(64)  NOT NULL,
    MinStock     DECIMAL(19,6) NOT NULL,
    CONSTRAINT PK_${SCHEMA}_BranchStock PRIMARY KEY (BranchId, IngredientId)`],

  // ---- kullanıcılar ve güvenlik
  // Rol tanımları: yalnızca değiştirilmiş varsayılan roller ve sonradan eklenen roller (bkz. server/roles.js)
  ['Roles', `
    Id           NVARCHAR(20)  NOT NULL PRIMARY KEY,
    Label        NVARCHAR(100) NOT NULL,
    Description  NVARCHAR(400) NULL,
    PermsJson    NVARCHAR(MAX) NOT NULL,
    SortOrder    INT           NOT NULL DEFAULT 0`],

  ['Users', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Username     NVARCHAR(100) NOT NULL,
    DisplayName  NVARCHAR(200) NOT NULL,
    Role         NVARCHAR(20)  NOT NULL,   -- admin | chef | purchasing | cashier | viewer | Roles.Id
    PasswordHash NVARCHAR(300) NOT NULL,
    Active       BIT           NOT NULL DEFAULT 1,
    MustChangePassword BIT     NOT NULL DEFAULT 0,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    LastLoginAt  DATETIME2(0)  NULL,
    CONSTRAINT UQ_${SCHEMA}_Users_Username UNIQUE (Username)`],

  // Oturum: çerezdeki rastgele anahtarın SHA-256 özeti saklanır (anahtarın kendisi değil)
  ['Sessions', `
    Id           NVARCHAR(128) NOT NULL PRIMARY KEY,
    UserId       NVARCHAR(64)  NOT NULL REFERENCES ${T('Users')}(Id) ON DELETE CASCADE,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    ExpiresAt    DATETIME2(0)  NOT NULL,
    LastSeenAt   DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UserAgent    NVARCHAR(300) NULL`],

  // Değişiklik kaydı (kim, ne zaman, hangi kayıt, eski → yeni)
  ['AuditLog', `
    Id           INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    At           DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UserId       NVARCHAR(64)  NULL,
    UserName     NVARCHAR(200) NULL,
    Action       NVARCHAR(20)  NOT NULL,   -- create | update | delete | import | reset | login | logout | password | user
    Entity       NVARCHAR(30)  NOT NULL,
    EntityId     NVARCHAR(64)  NULL,
    EntityName   NVARCHAR(300) NULL,
    Changes      NVARCHAR(MAX) NULL`],

  // Kayıt sürümleri: eşzamanlı düzenleme kontrolü ve değişiklik karşılaştırması için son hal
  ['EntityVersions', `
    Collection   NVARCHAR(30)  NOT NULL,
    EntityId     NVARCHAR(64)  NOT NULL,
    Version      INT           NOT NULL,
    ModifiedAt   DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    ModifiedBy   NVARCHAR(200) NULL,
    Snapshot     NVARCHAR(MAX) NULL,
    CONSTRAINT PK_${SCHEMA}_EntityVersions PRIMARY KEY (Collection, EntityId)`],

  // POS ürün adı → reçete eşleştirmesi (bir kez yapılır, sonraki aktarımlarda hatırlanır)
  ['PosMappings', `
    PosKey       NVARCHAR(200) NOT NULL PRIMARY KEY,
    PosName      NVARCHAR(200) NOT NULL,
    ProductId    NVARCHAR(64)  NULL,
    Ignored      BIT           NOT NULL DEFAULT 0,
    UpdatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedBy    NVARCHAR(200) NULL`],

  // POS rapor şablonları (sütun eşleştirmesi)
  ['PosTemplates', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Name         NVARCHAR(200) NOT NULL,
    Config       NVARCHAR(MAX) NOT NULL,
    UpdatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Satın alma siparişleri (hammadde silinse de geçmiş korunur: FK yok, ad saklanır)
  ['PurchaseOrders', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    Number       INT           NOT NULL,
    SupplierId   NVARCHAR(64)  NULL,
    SupplierName NVARCHAR(200) NULL,
    Status       NVARCHAR(12)  NOT NULL,   -- draft | ordered | received | cancelled
    OrderDate    DATE          NULL,
    ExpectedDate DATE          NULL,
    ReceivedDate DATE          NULL,
    Note         NVARCHAR(1000) NULL,
    CreatedBy    NVARCHAR(200) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  ['PurchaseOrderItems', `
    RowId        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderId      NVARCHAR(64)  NOT NULL REFERENCES ${T('PurchaseOrders')}(Id) ON DELETE CASCADE,
    SortOrder    INT           NOT NULL,
    IngredientId NVARCHAR(64)  NOT NULL,
    Name         NVARCHAR(200) NOT NULL,
    Packages     DECIMAL(19,6) NOT NULL,
    PackageSize  DECIMAL(19,6) NOT NULL,
    PackagePrice DECIMAL(19,4) NULL,
    ReceivedQty  DECIMAL(19,6) NULL,
    Note         NVARCHAR(300) NULL`],

  // Alış faturaları (dosya arşivi) ve fatura satırı → hammadde eşleştirme hafızası
  ['Invoices', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    InvoiceNo    NVARCHAR(100) NULL,
    InvoiceDate  DATE          NOT NULL,
    SupplierId   NVARCHAR(64)  NULL,
    SupplierName NVARCHAR(200) NULL,
    Subtotal     DECIMAL(19,4) NULL,
    Total        DECIMAL(19,4) NULL,
    FileName     NVARCHAR(260) NULL,
    MimeType     NVARCHAR(100) NULL,
    FileData     VARBINARY(MAX) NULL,
    Source       NVARCHAR(12)  NOT NULL,   -- xml | ai | manual
    Lines        NVARCHAR(MAX) NULL,
    CreatedBy    NVARCHAR(200) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  ['InvoiceMappings', `
    LineKey      NVARCHAR(200) NOT NULL PRIMARY KEY,
    Name         NVARCHAR(300) NOT NULL,
    IngredientId NVARCHAR(64)  NULL,
    Factor       DECIMAL(19,6) NULL,
    Ignored      BIT           NOT NULL DEFAULT 0,
    UpdatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Bildirimler (alarmlar), kullanıcı bazında okundu bilgisi ve alarm durum hafızası
  ['Notifications', `
    Id           INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    At           DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    Kind         NVARCHAR(20)  NOT NULL,   -- price | foodcost | stock | variance
    Severity     NVARCHAR(10)  NOT NULL,
    Title        NVARCHAR(300) NOT NULL,
    Body         NVARCHAR(MAX) NULL,
    Link         NVARCHAR(300) NULL`],

  ['NotificationReads', `
    NotificationId INT         NOT NULL REFERENCES ${T('Notifications')}(Id) ON DELETE CASCADE,
    UserId       NVARCHAR(64)  NOT NULL REFERENCES ${T('Users')}(Id) ON DELETE CASCADE,
    ReadAt       DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_${SCHEMA}_NotificationReads PRIMARY KEY (NotificationId, UserId)`],

  ['AlertState', `
    StateKey     NVARCHAR(200) NOT NULL PRIMARY KEY,
    Value        NVARCHAR(MAX) NULL,
    UpdatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  ['ImportIssues', `
    RowId        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    SortOrder    INT           NOT NULL,
    Level        NVARCHAR(10)  NOT NULL,
    Area         NVARCHAR(200) NULL,
    Item         NVARCHAR(300) NULL,
    Message      NVARCHAR(MAX) NULL`],

  // Ürün / ara reçete / adım fotoğrafları (fatura arşivi gibi veritabanında)
  ['Images', `
    Id           NVARCHAR(64)  NOT NULL PRIMARY KEY,
    MimeType     NVARCHAR(50)  NOT NULL,
    Data         VARBINARY(MAX) NOT NULL,
    Width        INT           NULL,
    Height       INT           NULL,
    CreatedBy    NVARCHAR(200) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  // Reçete sürüm geçmişi (ürün ve ara reçetenin her kaydedilen hali)
  ['EntityHistory', `
    RowId        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Collection   NVARCHAR(30)  NOT NULL,
    EntityId     NVARCHAR(64)  NOT NULL,
    Version      INT           NOT NULL,
    At           DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    ModifiedBy   NVARCHAR(200) NULL,
    Snapshot     NVARCHAR(MAX) NOT NULL`],
];

/** Sonradan eklenen sütunlar (mevcut tablolara ALTER ile eklenir) */
const columns = [
  // çoklu şube: mevcut kayıtlar ana şubeye (main) atanır
  ['StockMovements', 'BranchId', `NVARCHAR(64) NOT NULL CONSTRAINT DF_${SCHEMA}_StockMovements_Branch DEFAULT N'main'`],
  ['SalesOrders', 'BranchId', `NVARCHAR(64) NOT NULL CONSTRAINT DF_${SCHEMA}_SalesOrders_Branch DEFAULT N'main'`],
  ['SubStockMovements', 'BranchId', `NVARCHAR(64) NOT NULL CONSTRAINT DF_${SCHEMA}_SubStockMovements_Branch DEFAULT N'main'`],
  ['PurchaseOrders', 'BranchId', `NVARCHAR(64) NOT NULL CONSTRAINT DF_${SCHEMA}_PurchaseOrders_Branch DEFAULT N'main'`],
  ['Invoices', 'BranchId', `NVARCHAR(64) NOT NULL CONSTRAINT DF_${SCHEMA}_Invoices_Branch DEFAULT N'main'`],
  // kullanıcının erişebildiği şubeler (JSON dizi; NULL = tümü)
  ['Users', 'Branches', 'NVARCHAR(MAX) NULL'],
  ['Ingredients', 'MinStock', 'DECIMAL(19,6) NULL'],
  // alerjen kodları (JSON dizi; NULL = girilmemiş) ve 100 g/ml başına besin değeri (JSON)
  ['Ingredients', 'Allergens', 'NVARCHAR(400) NULL'],
  // reçete kartı: hazırlanış adımları, süreler, servis notu (JSON); ara reçete fotoğrafı
  ['Products', 'Card', 'NVARCHAR(MAX) NULL'],
  ['SubRecipes', 'Card', 'NVARCHAR(MAX) NULL'],
  ['SubRecipes', 'ImageUrl', 'NVARCHAR(1000) NULL'],
  ['SubRecipes', 'StockTracked', `BIT NOT NULL CONSTRAINT DF_${SCHEMA}_SubRecipes_StockTracked DEFAULT 0`],
  ['Ingredients', 'Nutrition', 'NVARCHAR(400) NULL'],
  // barkodlar (JSON dizi): kamerayla okutma ve e-Fatura satırı eşleştirmesi
  ['Ingredients', 'Barcodes', 'NVARCHAR(1000) NULL'],
  ['Products', 'HideInMenu', `BIT NOT NULL CONSTRAINT DF_${SCHEMA}_Products_HideInMenu DEFAULT 0`],
  // POS aktarımı: kaynak (manual | pos), dosya adı; kalemde menü fiyatı, indirim ve ikram adedi
  ['SalesOrders', 'Source', 'NVARCHAR(20) NULL'],
  ['Suppliers', 'LeadDays', 'INT NULL'],
  ['StockMovements', 'InvoiceId', 'NVARCHAR(64) NULL'],
  // mal girişinde tedarikçi ve fatura bilgisi; ürün bazlı firede ürün, adet ve aynı kaydın hareketlerini bağlayan BatchId
  ['StockMovements', 'SupplierId', 'NVARCHAR(64) NULL'],
  ['StockMovements', 'InvoiceNo', 'NVARCHAR(100) NULL'],
  ['StockMovements', 'InvoiceDate', 'DATE NULL'],
  ['StockMovements', 'ProductId', 'NVARCHAR(64) NULL'],
  ['StockMovements', 'ProductQty', 'DECIMAL(19,4) NULL'],
  ['StockMovements', 'BatchId', 'NVARCHAR(64) NULL'],
  ['Users', 'Email', 'NVARCHAR(200) NULL'],
  ['Users', 'NotifyPrefs', 'NVARCHAR(MAX) NULL'],
  // kişisel arayüz tercihleri (sol menü düzeni: favoriler, gizlenenler, sıralama)
  ['Users', 'UiPrefs', 'NVARCHAR(MAX) NULL'],
  // menüde gizli satır: gizleme menüye (dolayısıyla şubeye) özeldir, ürünün diğer menülerini etkilemez
  // şube bazında rol: { şubeId: rolId } (yoksa kullanıcının varsayılan rolü geçerli)
  ['Users', 'BranchRoles', 'NVARCHAR(MAX) NULL'],
  ['MenuItems', 'Hidden', `BIT NOT NULL CONSTRAINT DF_${SCHEMA}_MenuItems_Hidden DEFAULT 0`],
  ['SalesOrders', 'SourceRef', 'NVARCHAR(200) NULL'],
  ['SalesOrderItems', 'ListPrice', 'DECIMAL(19,4) NULL'],
  ['SalesOrderItems', 'Discount', 'DECIMAL(19,4) NULL'],
  ['SalesOrderItems', 'CompQty', 'DECIMAL(19,4) NULL'],
  // satış fiyatı senaryosu (Fiyat Simülasyonu → Ürün fiyatı zammı)
  ['Scenarios', 'PriceJson', 'NVARCHAR(MAX) NULL'],
];

const indexes = [
  ['IX_StockMovements_Ingredient', 'StockMovements', '(IngredientId, MoveDate)'],
  ['IX_StockMovements_Order', 'StockMovements', '(OrderId)'],
  ['IX_SalesOrders_Date', 'SalesOrders', '(OrderDate)'],
  ['IX_StockMovements_Invoice', 'StockMovements', '(InvoiceId)'],
  ['IX_StockMovements_Batch', 'StockMovements', '(BatchId)'],
  ['IX_SubStock_Sub', 'SubStockMovements', '(SubRecipeId, MoveDate)'],
  ['IX_SubStock_Batch', 'SubStockMovements', '(BatchId)'],
  ['IX_SubStock_Order', 'SubStockMovements', '(OrderId)'],
  ['IX_StockMovements_Branch', 'StockMovements', '(BranchId, IngredientId, MoveDate)'],
  ['IX_SalesOrders_Branch', 'SalesOrders', '(BranchId, OrderDate)'],
  ['IX_SubStock_Branch', 'SubStockMovements', '(BranchId, SubRecipeId)'],
  ['IX_EntityHistory_Entity', 'EntityHistory', '(Collection, EntityId, Version DESC)'],
  ['IX_Notifications_At', 'Notifications', '(Kind, At DESC)'],
  ['IX_Invoices_No', 'Invoices', '(InvoiceNo, SupplierName)'],
  ['IX_PurchaseOrderItems_Order', 'PurchaseOrderItems', '(OrderId, SortOrder)'],
  ['IX_PurchaseOrders_Status', 'PurchaseOrders', '(Status, CreatedAt)'],
  ['IX_AuditLog_At', 'AuditLog', '(At DESC)'],
  ['IX_AuditLog_Entity', 'AuditLog', '(Entity, EntityId, At DESC)'],
  ['IX_Sessions_User', 'Sessions', '(UserId)'],
  ['IX_RecipeLines_Owner', 'RecipeLines', '(OwnerType, OwnerId, SortOrder)'],
  ['IX_IngredientPrices_Ingredient', 'IngredientPrices', '(IngredientId, PriceDate)'],
  ['IX_MenuCategories_Menu', 'MenuCategories', '(MenuId, SortOrder)'],
  ['IX_MenuItems_Product', 'MenuItems', '(ProductId)'],
];

/** Tabloların sırası FK bağımlılığına göre; silme işlemleri tersten yapılır. */
export const TABLE_ORDER = tables.map(([n]) => n);

/**
 * Tablo tanımları okunaklı tek bir biçimde yazılır; burada MySQL'e çevrilir:
 * türler, varsayılanlar ve satır içi REFERENCES (MySQL bunları yok sayar) → tablo düzeyinde FOREIGN KEY.
 */
export function columnDDL(type) {
  return type
    .replace(/NVARCHAR\(MAX\)/gi, 'LONGTEXT')
    .replace(/VARBINARY\(MAX\)/gi, 'LONGBLOB')
    .replace(/NVARCHAR\((\d+)\)/gi, 'VARCHAR($1)')
    .replace(/\bBIT\b/g, 'TINYINT(1)')
    .replace(/DATETIME2\(0\)/gi, 'DATETIME')
    .replace(/\bDATETIME2\b/gi, 'DATETIME(3)')
    .replace(/\b(INT|BIGINT)\s+IDENTITY\(1,\s*1\)/gi, '$1 AUTO_INCREMENT')
    .replace(/DEFAULT\s+SYSUTCDATETIME\(\)/gi, 'DEFAULT CURRENT_TIMESTAMP')
    .replace(/CONSTRAINT\s+DF_\w+\s+DEFAULT/gi, 'DEFAULT')
    .replace(/DEFAULT\s+N'/gi, "DEFAULT '");
}

export function tableDDL(name, body) {
  const fks = [];
  const lines = body.replace(/--[^\n]*/g, '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.replace(/,$/, ''));
  const out = lines.map((line) => {
    let l = line;
    const ref = /\s+REFERENCES\s+(\S+?)\((\w+)\)((?:\s+ON\s+DELETE\s+(?:CASCADE|SET NULL|NO ACTION))?)/i.exec(l);
    const col = /^\[?([A-Za-z_]\w*)\]?\s/.exec(l)?.[1];
    if (ref && col) {
      fks.push(`FOREIGN KEY (\`${col}\`) REFERENCES ${ref[1]}(\`${ref[2]}\`)${ref[3]}`);
      l = l.replace(ref[0], '');
    }
    if (/^CONSTRAINT\s/i.test(l)) {
      return l
        .replace(/^CONSTRAINT\s+PK_\w+\s+PRIMARY KEY/i, 'PRIMARY KEY')
        .replace(/^CONSTRAINT\s+(UQ_\w+)\s+UNIQUE/i, 'UNIQUE KEY $1');
    }
    // sütun adı tırnaklanır (Key, Lines gibi ayrılmış sözcükler)
    return columnDDL(l.replace(/^\[?([A-Za-z_]\w*)\]?(\s)/, '`$1`$2'));
  });
  return `CREATE TABLE ${T(name)} (\n  ${[...out, ...fks].join(',\n  ')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;
}

const exists = async (pool, q, params) => {
  const r = pool.request();
  for (const [k, v] of Object.entries(params)) r.input(k, v);
  return (await r.query(q)).recordset.length > 0;
};

export async function migrate(log = console.log) {
  const pool = await getPool();
  for (const [name, body] of tables) {
    if (await exists(pool, 'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @t', { t: tableName(name) })) continue;
    await pool.request().query(tableDDL(name, body));
    log(`  + ${tableName(name)} oluşturuldu`);
  }
  for (const [table, col, type] of columns) {
    if (await exists(pool, 'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @t AND COLUMN_NAME = @c', { t: tableName(table), c: col })) continue;
    await pool.request().query(`ALTER TABLE ${T(table)} ADD COLUMN \`${col}\` ${columnDDL(type)}`);
    log(`  + ${tableName(table)}.${col} sütunu eklendi`);
  }
  // eski "ürünü menüde gizle" bayrağı → ürünün bulunduğu her menüde gizli satır (bir kez çalışır, sonra boşa döner)
  await pool.request().query(`
    UPDATE ${T('MenuItems')} mi JOIN ${T('Products')} p ON p.Id = mi.ProductId SET mi.Hidden = 1 WHERE p.HideInMenu = 1;
    UPDATE ${T('Products')} SET HideInMenu = 0 WHERE HideInMenu = 1;`);
  // eski tek "min. stok" → her şubeye kopyalanır, hammadde kaydındaki değer temizlenir (bir kez)
  await pool.request().query(`
    INSERT IGNORE INTO ${T('BranchStock')} (BranchId, IngredientId, MinStock)
      SELECT b.Id, i.Id, i.MinStock FROM ${T('Ingredients')} i
      CROSS JOIN (SELECT Id FROM ${T('Branches')} UNION SELECT 'main') b
      WHERE i.MinStock > 0;
    UPDATE ${T('Ingredients')} SET MinStock = NULL WHERE MinStock IS NOT NULL;`);
  // ana şube her zaman vardır
  await pool.request().query(`INSERT IGNORE INTO ${T('Branches')} (Id, Name, SortOrder) VALUES ('main', 'Merkez', 0)`);
  for (const [ix, table, cols] of indexes) {
    if (await exists(pool, 'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @t AND INDEX_NAME = @i', { t: tableName(table), i: ix })) continue;
    await pool.request().query(`CREATE INDEX \`${ix}\` ON ${T(table)} ${cols}`);
  }
}
