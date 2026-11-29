using CostApp.Domain.Inventory;
using CostApp.Domain.Planning;
using CostApp.Domain.Purchasing;
using CostApp.Domain.Sales;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace CostApp.Infrastructure.Persistence.Configurations;

internal sealed class StockMovementConfiguration : IEntityTypeConfiguration<StockMovement>
{
    public void Configure(EntityTypeBuilder<StockMovement> b)
    {
        b.ToTable("StockMovements");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasMaxLength(64);
        b.Property(x => x.BranchId).HasMaxLength(64).IsRequired();
        b.Property(x => x.MoveType).HasMaxLength(12).IsRequired();
        b.Property(x => x.IngredientId).HasMaxLength(64).IsRequired();
        b.Property(x => x.OrderId).HasMaxLength(64);
        b.Property(x => x.Note).HasMaxLength(500);
        b.Property(x => x.InvoiceId).HasMaxLength(64);
        b.Property(x => x.SupplierId).HasMaxLength(64);
        b.Property(x => x.InvoiceNo).HasMaxLength(100);
        b.Property(x => x.ProductId).HasMaxLength(64);
        b.Property(x => x.ProductQty).HasPrecision(19, 4);
        b.Property(x => x.BatchId).HasMaxLength(64);
        b.HasIndex(x => new { x.BranchId, x.IngredientId, x.MoveDate });
        b.HasIndex(x => x.OrderId);
        b.HasIndex(x => x.InvoiceId);
        b.HasIndex(x => x.BatchId);
    }
}

internal sealed class SubStockMovementConfiguration : IEntityTypeConfiguration<SubStockMovement>
{
    public void Configure(EntityTypeBuilder<SubStockMovement> b)
    {
        b.ToTable("SubStockMovements");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasMaxLength(64);
        b.Property(x => x.BranchId).HasMaxLength(64).IsRequired();
        b.Property(x => x.MoveType).HasMaxLength(12).IsRequired();
        b.Property(x => x.SubRecipeId).HasMaxLength(64).IsRequired();
        b.Property(x => x.OrderId).HasMaxLength(64);
        b.Property(x => x.BatchId).HasMaxLength(64);
        b.Property(x => x.Note).HasMaxLength(500);
        b.Property(x => x.CreatedBy).HasMaxLength(200);
        b.HasIndex(x => new { x.BranchId, x.SubRecipeId });
        b.HasIndex(x => x.BatchId);
        b.HasIndex(x => x.OrderId);
    }
}

internal sealed class BranchStockConfiguration : IEntityTypeConfiguration<BranchStockLevel>
{
    public void Configure(EntityTypeBuilder<BranchStockLevel> b)
    {
        b.ToTable("BranchStock");
        b.HasKey(x => new { x.BranchId, x.IngredientId });
        b.Property(x => x.BranchId).HasMaxLength(64);
        b.Property(x => x.IngredientId).HasMaxLength(64);
    }
}

internal sealed class CountTemplateConfiguration : IEntityTypeConfiguration<CountTemplate>
{
    public void Configure(EntityTypeBuilder<CountTemplate> b)
    {
        b.Root("CountTemplates");
        b.Property(x => x.BranchId).HasMaxLength(64).IsRequired();
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.UpdatedBy).HasMaxLength(200);
        b.Property(x => x.Items).HasJsonConversion();
    }
}

internal sealed class SalesOrderConfiguration : IEntityTypeConfiguration<SalesOrder>
{
    public void Configure(EntityTypeBuilder<SalesOrder> b)
    {
        b.Root("SalesOrders");
        b.Property(x => x.BranchId).HasMaxLength(64).IsRequired();
        b.Property(x => x.Note).HasMaxLength(500);
        b.Property(x => x.Source).HasMaxLength(20).IsRequired();
        b.Property(x => x.SourceRef).HasMaxLength(200);
        b.Property(x => x.Items).HasJsonConversion();
        b.HasIndex(x => new { x.BranchId, x.OrderDate });
    }
}

internal sealed class PosMappingConfiguration : IEntityTypeConfiguration<PosMapping>
{
    public void Configure(EntityTypeBuilder<PosMapping> b)
    {
        b.Root("PosMappings", 200);
        b.Property(x => x.PosName).HasMaxLength(200).IsRequired();
        b.Property(x => x.ProductId).HasMaxLength(64);
        b.Property(x => x.UpdatedBy).HasMaxLength(200);
    }
}

internal sealed class PosTemplateConfiguration : IEntityTypeConfiguration<PosTemplate>
{
    public void Configure(EntityTypeBuilder<PosTemplate> b)
    {
        b.Root("PosTemplates");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.Config).IsRequired();
    }
}

internal sealed class PurchaseOrderConfiguration : IEntityTypeConfiguration<PurchaseOrder>
{
    public void Configure(EntityTypeBuilder<PurchaseOrder> b)
    {
        b.Root("PurchaseOrders");
        b.Property(x => x.BranchId).HasMaxLength(64).IsRequired();
        b.Property(x => x.SupplierId).HasMaxLength(64);
        b.Property(x => x.SupplierName).HasMaxLength(200);
        b.Property(x => x.Status).HasMaxLength(12).IsRequired();
        b.Property(x => x.Note).HasMaxLength(1000);
        b.Property(x => x.CreatedBy).HasMaxLength(200);
        b.Property(x => x.Items).HasJsonConversion();
        b.Ignore(x => x.DisplayName);
        b.HasIndex(x => new { x.Status, x.CreatedAt });
    }
}

internal sealed class InvoiceConfiguration : IEntityTypeConfiguration<Invoice>
{
    public void Configure(EntityTypeBuilder<Invoice> b)
    {
        b.Root("Invoices");
        b.Property(x => x.BranchId).HasMaxLength(64).IsRequired();
        b.Property(x => x.InvoiceNo).HasMaxLength(100);
        b.Property(x => x.SupplierId).HasMaxLength(64);
        b.Property(x => x.SupplierName).HasMaxLength(200);
        b.Property(x => x.Subtotal).HasPrecision(19, 4);
        b.Property(x => x.Total).HasPrecision(19, 4);
        b.Property(x => x.FileName).HasMaxLength(260);
        b.Property(x => x.MimeType).HasMaxLength(100);
        b.Property(x => x.Source).HasMaxLength(12).IsRequired();
        b.Property(x => x.CreatedBy).HasMaxLength(200);
        b.HasIndex(x => new { x.InvoiceNo, x.SupplierName });
    }
}

internal sealed class InvoiceMappingConfiguration : IEntityTypeConfiguration<InvoiceMapping>
{
    public void Configure(EntityTypeBuilder<InvoiceMapping> b)
    {
        b.Root("InvoiceMappings", 200);
        b.Property(x => x.Name).HasMaxLength(300).IsRequired();
        b.Property(x => x.IngredientId).HasMaxLength(64);
    }
}

internal sealed class InvoicePdfTemplateConfiguration : IEntityTypeConfiguration<InvoicePdfTemplate>
{
    public void Configure(EntityTypeBuilder<InvoicePdfTemplate> b)
    {
        b.Root("InvoicePdfTemplates", 120);
        b.Property(x => x.Name).HasMaxLength(200);
        b.Property(x => x.UpdatedBy).HasMaxLength(200);
        b.Property(x => x.Headers).HasJsonConversion();
    }
}

internal sealed class BudgetConfiguration : IEntityTypeConfiguration<Budget>
{
    public void Configure(EntityTypeBuilder<Budget> b)
    {
        b.ToTable("Budgets");
        b.HasKey(x => new { x.BranchId, x.Month });
        b.Property(x => x.BranchId).HasMaxLength(64);
        b.Property(x => x.Month).HasMaxLength(7);
        b.Property(x => x.Revenue).HasPrecision(19, 2);
        b.Property(x => x.FoodCostPct).HasPrecision(9, 2);
        b.Property(x => x.Purchases).HasPrecision(19, 2);
    }
}
