import { SCHEMA, T, getPool } from './db.js';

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
    MoveType     NVARCHAR(12)  NOT NULL,   -- sale | purchase | count | waste | adjust
    IngredientId NVARCHAR(64)  NOT NULL REFERENCES ${T('Ingredients')}(Id) ON DELETE CASCADE,
    Qty          DECIMAL(19,6) NOT NULL,
    UnitPrice    DECIMAL(19,6) NULL,       -- alışta paket fiyatı
    OrderId      NVARCHAR(64)  NULL REFERENCES ${T('SalesOrders')}(Id) ON DELETE CASCADE,
    Note         NVARCHAR(500) NULL,
    CreatedAt    DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()`],

  ['ImportIssues', `
    RowId        INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    SortOrder    INT           NOT NULL,
    Level        NVARCHAR(10)  NOT NULL,
    Area         NVARCHAR(200) NULL,
    Item         NVARCHAR(300) NULL,
    Message      NVARCHAR(MAX) NULL`],
];

/** Sonradan eklenen sütunlar (mevcut tablolara ALTER ile eklenir) */
const columns = [
  ['Ingredients', 'MinStock', 'DECIMAL(19,6) NULL'],
  ['Products', 'HideInMenu', `BIT NOT NULL CONSTRAINT DF_${SCHEMA}_Products_HideInMenu DEFAULT 0`],
];

const indexes = [
  ['IX_StockMovements_Ingredient', 'StockMovements', '(IngredientId, MoveDate)'],
  ['IX_StockMovements_Order', 'StockMovements', '(OrderId)'],
  ['IX_SalesOrders_Date', 'SalesOrders', '(OrderDate)'],
  ['IX_RecipeLines_Owner', 'RecipeLines', '(OwnerType, OwnerId, SortOrder)'],
  ['IX_IngredientPrices_Ingredient', 'IngredientPrices', '(IngredientId, PriceDate)'],
  ['IX_MenuCategories_Menu', 'MenuCategories', '(MenuId, SortOrder)'],
  ['IX_MenuItems_Product', 'MenuItems', '(ProductId)'],
];

/** Tabloların sırası FK bağımlılığına göre; silme işlemleri tersten yapılır. */
export const TABLE_ORDER = tables.map(([n]) => n);

export async function migrate(log = console.log) {
  const pool = await getPool();
  await pool.request().query(`IF SCHEMA_ID(N'${SCHEMA}') IS NULL EXEC(N'CREATE SCHEMA [${SCHEMA}]')`);
  for (const [name, body] of tables) {
    const r = await pool.request().query(`
      IF OBJECT_ID(N'${SCHEMA}.${name}', N'U') IS NULL
      BEGIN
        CREATE TABLE ${T(name)} (${body});
        SELECT 1 AS created;
      END`);
    if (r.recordset?.length) log(`  + ${SCHEMA}.${name} oluşturuldu`);
  }
  for (const [table, col, type] of columns) {
    const r = await pool.request().query(`
      IF COL_LENGTH(N'${SCHEMA}.${table}', N'${col}') IS NULL
      BEGIN
        ALTER TABLE ${T(table)} ADD [${col}] ${type};
        SELECT 1 AS added;
      END`);
    if (r.recordset?.length) log(`  + ${SCHEMA}.${table}.${col} sütunu eklendi`);
  }
  for (const [ix, table, cols] of indexes) {
    await pool.request().query(`
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'${ix}' AND object_id = OBJECT_ID(N'${SCHEMA}.${table}'))
        CREATE INDEX [${ix}] ON ${T(table)} ${cols};`);
  }
}
