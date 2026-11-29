using CostApp.Domain.Audit;
using CostApp.Domain.Catalog;
using CostApp.Domain.Documents;
using CostApp.Domain.Identity;
using CostApp.Domain.Media;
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

    Task<int> SaveChangesAsync(CancellationToken ct = default);

    /// <summary>İşi tek veritabanı işleminde çalıştırır (birden çok kayıt adımı olan senaryolar için).</summary>
    Task<T> InTransactionAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken ct = default);
}
