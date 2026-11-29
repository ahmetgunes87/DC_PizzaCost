using CostApp.Domain.Audit;
using CostApp.Domain.Catalog;
using CostApp.Domain.Documents;
using CostApp.Domain.Identity;
using CostApp.Domain.Media;
using CostApp.Domain.Notifications;
using CostApp.Domain.Inventory;
using CostApp.Domain.Planning;
using CostApp.Domain.Purchasing;
using CostApp.Domain.Sales;
using CostApp.Domain.Organization;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Abstractions;

/// <summary>
/// Uygulama katmanının veri erişimi. EF Core'un sağlayıcıdan bağımsız çekirdeğine dayanır; sağlayıcı (MySQL, SQL Server …)
/// yalnızca Infrastructure'da seçilir. Aggregate'ler kökleri üzerinden yüklenip kaydedilir.
/// </summary>
public interface IAppDbContext
{
    DbSet<Branch> Branches { get; }
    DbSet<User> Users { get; }
    DbSet<Role> Roles { get; }
    DbSet<Session> Sessions { get; }
    DbSet<Ingredient> Ingredients { get; }
    DbSet<SubRecipe> SubRecipes { get; }
    DbSet<Product> Products { get; }
    DbSet<Topping> Toppings { get; }
    DbSet<Menu> Menus { get; }
    DbSet<Supplier> Suppliers { get; }
    DbSet<SupplierItem> SupplierItems { get; }
    DbSet<Scenario> Scenarios { get; }
    DbSet<AppDocument> Documents { get; }
    DbSet<AuditEntry> AuditLog { get; }
    DbSet<HistorySnapshot> History { get; }
    DbSet<Image> Images { get; }
    DbSet<StockMovement> StockMovements { get; }
    DbSet<SubStockMovement> SubStockMovements { get; }
    DbSet<BranchStockLevel> BranchStock { get; }
    DbSet<CountTemplate> CountTemplates { get; }
    DbSet<SalesOrder> SalesOrders { get; }
    DbSet<PosMapping> PosMappings { get; }
    DbSet<PosTemplate> PosTemplates { get; }
    DbSet<PurchaseOrder> PurchaseOrders { get; }
    DbSet<Invoice> Invoices { get; }
    DbSet<InvoiceMapping> InvoiceMappings { get; }
    DbSet<InvoicePdfTemplate> InvoicePdfTemplates { get; }
    DbSet<Budget> Budgets { get; }
    DbSet<Notification> Notifications { get; }
    DbSet<NotificationRead> NotificationReads { get; }
    DbSet<AlertState> AlertState { get; }
    DbSet<CostApp.Domain.Assistant.AssistantReport> AssistantReports { get; }

    Task<int> SaveChangesAsync(CancellationToken ct = default);

    /// <summary>İşi tek veritabanı işleminde çalıştırır (birden çok kayıt adımı olan senaryolar için).</summary>
    Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken ct = default);
}
