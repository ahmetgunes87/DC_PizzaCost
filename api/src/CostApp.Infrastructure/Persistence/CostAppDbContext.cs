using System.Linq.Expressions;
using CostApp.Application.Abstractions;
using CostApp.Domain.Abstractions;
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
using Microsoft.Extensions.Options;

namespace CostApp.Infrastructure.Persistence;

public sealed class CostAppDbContext : DbContext, IUnitOfWork, IAppDbContext, Microsoft.AspNetCore.DataProtection.EntityFrameworkCore.IDataProtectionKeyContext
{
    /// <summary>Şifreleme anahtarları (SMTP şifresi gibi gizli ayarlar için).</summary>
    public DbSet<Microsoft.AspNetCore.DataProtection.EntityFrameworkCore.DataProtectionKey> DataProtectionKeys => Set<Microsoft.AspNetCore.DataProtection.EntityFrameworkCore.DataProtectionKey>();

    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<User> Users => Set<User>();
    public DbSet<Role> Roles => Set<Role>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Ingredient> Ingredients => Set<Ingredient>();
    public DbSet<SubRecipe> SubRecipes => Set<SubRecipe>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<Topping> Toppings => Set<Topping>();
    public DbSet<Menu> Menus => Set<Menu>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<SupplierItem> SupplierItems => Set<SupplierItem>();
    public DbSet<Scenario> Scenarios => Set<Scenario>();
    public DbSet<AppDocument> Documents => Set<AppDocument>();
    public DbSet<AuditEntry> AuditLog => Set<AuditEntry>();
    public DbSet<HistorySnapshot> History => Set<HistorySnapshot>();
    public DbSet<Image> Images => Set<Image>();
    public DbSet<StockMovement> StockMovements => Set<StockMovement>();
    public DbSet<SubStockMovement> SubStockMovements => Set<SubStockMovement>();
    public DbSet<BranchStockLevel> BranchStock => Set<BranchStockLevel>();
    public DbSet<CountTemplate> CountTemplates => Set<CountTemplate>();
    public DbSet<SalesOrder> SalesOrders => Set<SalesOrder>();
    public DbSet<PosMapping> PosMappings => Set<PosMapping>();
    public DbSet<PosTemplate> PosTemplates => Set<PosTemplate>();
    public DbSet<PurchaseOrder> PurchaseOrders => Set<PurchaseOrder>();
    public DbSet<Invoice> Invoices => Set<Invoice>();
    public DbSet<InvoiceMapping> InvoiceMappings => Set<InvoiceMapping>();
    public DbSet<InvoicePdfTemplate> InvoicePdfTemplates => Set<InvoicePdfTemplate>();
    public DbSet<Budget> Budgets => Set<Budget>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<NotificationRead> NotificationReads => Set<NotificationRead>();
    public DbSet<AlertState> AlertState => Set<AlertState>();
    public DbSet<CostApp.Domain.Assistant.AssistantReport> AssistantReports => Set<CostApp.Domain.Assistant.AssistantReport>();

    public async Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken ct = default)
    {
        if (Database.CurrentTransaction is not null) return await work(ct);
        await using var tx = await Database.BeginTransactionAsync(ct);
        var result = await work(ct);
        await tx.CommitAsync(ct);
        return result;
    }

    private readonly string _prefix;
    private readonly ICurrentBranch? _branch;

    public CostAppDbContext(DbContextOptions<CostAppDbContext> options, IOptions<DatabaseOptions> db, ICurrentBranch? branch = null)
        : base(options)
    {
        _prefix = db.Value.TablePrefix;
        _branch = branch;
    }

    internal string TablePrefix => _prefix;

    /// <summary>Global sorgu filtresinin okuduğu şube (istek yoksa ana şube).</summary>
    internal string CurrentBranchId => _branch?.Id ?? Branch.MainId;

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        configurationBuilder.Properties<DateTime>().HaveConversion<UtcDateTimeConverter>();
        configurationBuilder.Properties<DateOnly>().HaveConversion<DateOnlyConverter>().HaveColumnType("date");
        configurationBuilder.Properties<decimal>().HavePrecision(19, 6);
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        var b = modelBuilder;
        b.ApplyConfigurationsFromAssembly(typeof(CostAppDbContext).Assembly);
        b.Entity<Microsoft.AspNetCore.DataProtection.EntityFrameworkCore.DataProtectionKey>(k =>
        {
            k.ToTable("DataProtectionKeys");
            k.Property(x => x.FriendlyName).HasMaxLength(200);
        });

        foreach (var entity in b.Model.GetEntityTypes().Where(e => !e.IsOwned()))
        {
            // tablo öneki
            var name = entity.GetTableName();
            if (name is not null && !name.StartsWith(_prefix, StringComparison.Ordinal)) entity.SetTableName(_prefix + name);

            // aggregate sürümü = iyimser kilit
            if (typeof(IAggregateRoot).IsAssignableFrom(entity.ClrType))
                b.Entity(entity.ClrType).Property(nameof(IAggregateRoot.Version)).IsConcurrencyToken();

            // şubeye ait kayıtlar yalnızca seçili şubede görünür
            if (typeof(IBranchScoped).IsAssignableFrom(entity.ClrType) && entity.BaseType is null)
                b.Entity(entity.ClrType).HasQueryFilter(BranchFilter(entity.ClrType));
        }
    }

    private LambdaExpression BranchFilter(Type type)
    {
        var p = Expression.Parameter(type, "e");
        var branch = Expression.Property(Expression.Constant(this), nameof(CurrentBranchId));
        var body = Expression.Equal(Expression.Property(p, nameof(IBranchScoped.BranchId)), branch);
        return Expression.Lambda(body, p);
    }

    public override async Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        foreach (var entry in ChangeTracker.Entries<IAggregateRoot>())
        {
            if (entry.State is EntityState.Added or EntityState.Modified || HasChangedOwned(entry))
                entry.Entity.IncrementVersion();
        }
        return await base.SaveChangesAsync(cancellationToken);
    }

    private static bool HasChangedOwned(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry entry) =>
        entry.Navigations.Any(n => n.IsModified) ||
        entry.References.Any(r => r.TargetEntry is { State: EntityState.Added or EntityState.Modified or EntityState.Deleted });
}
