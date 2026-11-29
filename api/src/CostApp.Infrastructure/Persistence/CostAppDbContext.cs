using System.Linq.Expressions;
using CostApp.Application.Abstractions;
using CostApp.Domain.Abstractions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace CostApp.Infrastructure.Persistence;

public sealed class CostAppDbContext : DbContext, IUnitOfWork
{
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
    internal string CurrentBranchId => _branch?.Id ?? Domain.Organization.Branch.MainId;

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        configurationBuilder.Properties<DateTime>().HaveConversion<UtcDateTimeConverter>();
        configurationBuilder.Properties<decimal>().HavePrecision(19, 6);
        configurationBuilder.Properties<string>().HaveMaxLength(200);
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        var b = modelBuilder;
        b.ApplyConfigurationsFromAssembly(typeof(CostAppDbContext).Assembly);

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
