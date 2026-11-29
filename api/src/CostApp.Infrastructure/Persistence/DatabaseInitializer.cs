using CostApp.Application.Abstractions;
using CostApp.Domain.Organization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace CostApp.Infrastructure.Persistence;

/// <summary>Açılışta şemayı günceller ve zorunlu kayıtları (ana şube) oluşturur.</summary>
public sealed class DatabaseInitializer(IServiceProvider services, ILogger<DatabaseInitializer> log)
{
    public async Task InitializeAsync(CancellationToken ct = default)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CostAppDbContext>();
        var opts = scope.ServiceProvider.GetRequiredService<IOptions<DatabaseOptions>>().Value;
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();

        if (opts.Provider == DatabaseProvider.Sqlite) await db.Database.EnsureCreatedAsync(ct);
        else if (opts.AutoMigrate)
        {
            var pending = (await db.Database.GetPendingMigrationsAsync(ct)).ToList();
            if (pending.Count > 0)
            {
                log.LogInformation("Veritabanı güncelleniyor: {Migrations}", string.Join(", ", pending));
                await db.Database.MigrateAsync(ct);
            }
        }

        if (!await db.Set<Branch>().AnyAsync(x => x.Id == Branch.MainId, ct))
        {
            db.Add(Branch.CreateMain(clock.UtcNow));
            await db.SaveChangesAsync(ct);
        }
    }
}
