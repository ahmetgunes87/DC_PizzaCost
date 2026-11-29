using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CostApp.Migrations.MySql.Migrations
{
    /// <inheritdoc />
    public partial class Operations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "cost_BranchStock",
                columns: table => new
                {
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    IngredientId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    MinStock = table.Column<decimal>(type: "decimal(19,6)", precision: 19, scale: 6, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_BranchStock", x => new { x.BranchId, x.IngredientId });
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_Budgets",
                columns: table => new
                {
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    Month = table.Column<string>(type: "varchar(7)", maxLength: 7, nullable: false),
                    Revenue = table.Column<decimal>(type: "decimal(19,2)", precision: 19, scale: 2, nullable: true),
                    FoodCostPct = table.Column<decimal>(type: "decimal(9,2)", precision: 9, scale: 2, nullable: true),
                    Purchases = table.Column<decimal>(type: "decimal(19,2)", precision: 19, scale: 2, nullable: true),
                    UpdatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_Budgets", x => new { x.BranchId, x.Month });
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_CountTemplates",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    Name = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: false),
                    Items = table.Column<string>(type: "longtext", nullable: false),
                    SortOrder = table.Column<int>(type: "int", nullable: false),
                    UpdatedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    UpdatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_CountTemplates", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_InvoiceMappings",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: false),
                    Name = table.Column<string>(type: "varchar(300)", maxLength: 300, nullable: false),
                    IngredientId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    Factor = table.Column<decimal>(type: "decimal(19,6)", precision: 19, scale: 6, nullable: true),
                    Ignored = table.Column<bool>(type: "tinyint(1)", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_InvoiceMappings", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_InvoicePdfTemplates",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(120)", maxLength: 120, nullable: false),
                    Name = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    Headers = table.Column<string>(type: "longtext", nullable: false),
                    UpdatedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    UpdatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_InvoicePdfTemplates", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_Invoices",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    InvoiceNo = table.Column<string>(type: "varchar(100)", maxLength: 100, nullable: true),
                    InvoiceDate = table.Column<DateTime>(type: "date", nullable: false),
                    SupplierId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    SupplierName = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    Subtotal = table.Column<decimal>(type: "decimal(19,4)", precision: 19, scale: 4, nullable: true),
                    Total = table.Column<decimal>(type: "decimal(19,4)", precision: 19, scale: 4, nullable: true),
                    FileName = table.Column<string>(type: "varchar(260)", maxLength: 260, nullable: true),
                    MimeType = table.Column<string>(type: "varchar(100)", maxLength: 100, nullable: true),
                    FileData = table.Column<byte[]>(type: "longblob", nullable: true),
                    Source = table.Column<string>(type: "varchar(12)", maxLength: 12, nullable: false),
                    Lines = table.Column<string>(type: "longtext", nullable: true),
                    CreatedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_Invoices", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_PosMappings",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: false),
                    PosName = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: false),
                    ProductId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    Ignored = table.Column<bool>(type: "tinyint(1)", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    UpdatedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_PosMappings", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_PosTemplates",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    Name = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: false),
                    Config = table.Column<string>(type: "longtext", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_PosTemplates", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_PurchaseOrders",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    Number = table.Column<int>(type: "int", nullable: false),
                    SupplierId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    SupplierName = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    Status = table.Column<string>(type: "varchar(12)", maxLength: 12, nullable: false),
                    OrderDate = table.Column<DateTime>(type: "date", nullable: true),
                    ExpectedDate = table.Column<DateTime>(type: "date", nullable: true),
                    ReceivedDate = table.Column<DateTime>(type: "date", nullable: true),
                    Note = table.Column<string>(type: "varchar(1000)", maxLength: 1000, nullable: true),
                    CreatedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    Items = table.Column<string>(type: "longtext", nullable: false),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_PurchaseOrders", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_SalesOrders",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    OrderDate = table.Column<DateTime>(type: "date", nullable: false),
                    Note = table.Column<string>(type: "varchar(500)", maxLength: 500, nullable: true),
                    Source = table.Column<string>(type: "varchar(20)", maxLength: 20, nullable: false),
                    SourceRef = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    Items = table.Column<string>(type: "longtext", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    Version = table.Column<int>(type: "int", nullable: false),
                    LastModifiedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    LastModifiedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_SalesOrders", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_StockMovements",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    MoveDate = table.Column<DateTime>(type: "date", nullable: false),
                    MoveType = table.Column<string>(type: "varchar(12)", maxLength: 12, nullable: false),
                    IngredientId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    Qty = table.Column<decimal>(type: "decimal(19,6)", precision: 19, scale: 6, nullable: false),
                    UnitPrice = table.Column<decimal>(type: "decimal(19,6)", precision: 19, scale: 6, nullable: true),
                    OrderId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    Note = table.Column<string>(type: "varchar(500)", maxLength: 500, nullable: true),
                    InvoiceId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    SupplierId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    InvoiceNo = table.Column<string>(type: "varchar(100)", maxLength: 100, nullable: true),
                    InvoiceDate = table.Column<DateTime>(type: "date", nullable: true),
                    ProductId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    ProductQty = table.Column<decimal>(type: "decimal(19,4)", precision: 19, scale: 4, nullable: true),
                    BatchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_StockMovements", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateTable(
                name: "cost_SubStockMovements",
                columns: table => new
                {
                    Id = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    BranchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    MoveDate = table.Column<DateTime>(type: "date", nullable: false),
                    MoveType = table.Column<string>(type: "varchar(12)", maxLength: 12, nullable: false),
                    SubRecipeId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: false),
                    Qty = table.Column<decimal>(type: "decimal(19,6)", precision: 19, scale: 6, nullable: false),
                    OrderId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    BatchId = table.Column<string>(type: "varchar(64)", maxLength: 64, nullable: true),
                    Note = table.Column<string>(type: "varchar(500)", maxLength: 500, nullable: true),
                    CreatedBy = table.Column<string>(type: "varchar(200)", maxLength: 200, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_cost_SubStockMovements", x => x.Id);
                })
                .Annotation("MySQL:Charset", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_cost_Invoices_InvoiceNo_SupplierName",
                table: "cost_Invoices",
                columns: new[] { "InvoiceNo", "SupplierName" });

            migrationBuilder.CreateIndex(
                name: "IX_cost_PurchaseOrders_Status_CreatedAt",
                table: "cost_PurchaseOrders",
                columns: new[] { "Status", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_cost_SalesOrders_BranchId_OrderDate",
                table: "cost_SalesOrders",
                columns: new[] { "BranchId", "OrderDate" });

            migrationBuilder.CreateIndex(
                name: "IX_cost_StockMovements_BatchId",
                table: "cost_StockMovements",
                column: "BatchId");

            migrationBuilder.CreateIndex(
                name: "IX_cost_StockMovements_BranchId_IngredientId_MoveDate",
                table: "cost_StockMovements",
                columns: new[] { "BranchId", "IngredientId", "MoveDate" });

            migrationBuilder.CreateIndex(
                name: "IX_cost_StockMovements_InvoiceId",
                table: "cost_StockMovements",
                column: "InvoiceId");

            migrationBuilder.CreateIndex(
                name: "IX_cost_StockMovements_OrderId",
                table: "cost_StockMovements",
                column: "OrderId");

            migrationBuilder.CreateIndex(
                name: "IX_cost_SubStockMovements_BatchId",
                table: "cost_SubStockMovements",
                column: "BatchId");

            migrationBuilder.CreateIndex(
                name: "IX_cost_SubStockMovements_BranchId_SubRecipeId",
                table: "cost_SubStockMovements",
                columns: new[] { "BranchId", "SubRecipeId" });

            migrationBuilder.CreateIndex(
                name: "IX_cost_SubStockMovements_OrderId",
                table: "cost_SubStockMovements",
                column: "OrderId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "cost_BranchStock");

            migrationBuilder.DropTable(
                name: "cost_Budgets");

            migrationBuilder.DropTable(
                name: "cost_CountTemplates");

            migrationBuilder.DropTable(
                name: "cost_InvoiceMappings");

            migrationBuilder.DropTable(
                name: "cost_InvoicePdfTemplates");

            migrationBuilder.DropTable(
                name: "cost_Invoices");

            migrationBuilder.DropTable(
                name: "cost_PosMappings");

            migrationBuilder.DropTable(
                name: "cost_PosTemplates");

            migrationBuilder.DropTable(
                name: "cost_PurchaseOrders");

            migrationBuilder.DropTable(
                name: "cost_SalesOrders");

            migrationBuilder.DropTable(
                name: "cost_StockMovements");

            migrationBuilder.DropTable(
                name: "cost_SubStockMovements");
        }
    }
}
