using CostApp.Application.Abstractions;
using CostApp.Domain.Abstractions;
using CostApp.Infrastructure.Caching;
using CostApp.Infrastructure.Persistence;
using CostApp.Infrastructure.Time;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Caching.StackExchangeRedis;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using ZiggyCreatures.Caching.Fusion;
using ZiggyCreatures.Caching.Fusion.Backplane.StackExchangeRedis;
using ZiggyCreatures.Caching.Fusion.Serialization.SystemTextJson;

namespace CostApp.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<DatabaseOptions>(config.GetSection(DatabaseOptions.Section));
        services.PostConfigure<DatabaseOptions>(db => LegacyEnvironment.Apply(config, db));
        services.AddSingleton<IClock, SystemClock>();

        services.AddDbContext<CostAppDbContext>((sp, o) => Configure(o, sp.GetRequiredService<IOptions<DatabaseOptions>>().Value));
        services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<CostAppDbContext>());
        services.AddScoped<IAppDbContext>(sp => sp.GetRequiredService<CostAppDbContext>());
        services.AddSingleton<IPasswordHasher, Security.PasswordHasher>();
        services.AddSingleton<IAiClient, Ai.ClaudeClient>();
        services.AddSingleton<IMailConfigProvider, Mail.MailConfigProvider>();
        services.AddSingleton<IMailSender, Mail.SmtpMailSender>();
        services.AddDataProtection().SetApplicationName("CostApp").PersistKeysToDbContext<CostAppDbContext>();
        services.AddSingleton<ISecretProtector, Mail.DataProtectionSecretProtector>();
        services.AddSingleton<Application.Data.ISeedSource>(new Data.FileSeedSource(Path.Combine(AppContext.BaseDirectory, "seed.json")));
        services.AddSingleton<DatabaseInitializer>();

        // önbellek: Redis bağlantısı verilirse L2 + backplane, yoksa yalnızca bellek
        var redis = config["Cache:Redis"];
        var fusion = services.AddFusionCache()
            // önbellekte değer demeti (tuple) tutulmuyor; her açılıştaki serileştirici uyarısı gereksiz
            .WithOptions(o => o.SerializationConfigIssuesLogLevel = Microsoft.Extensions.Logging.LogLevel.None)
            .WithDefaultEntryOptions(o => { o.Duration = TimeSpan.FromMinutes(10); o.IsFailSafeEnabled = true; o.FailSafeMaxDuration = TimeSpan.FromHours(1); })
            .WithSerializer(new FusionCacheSystemTextJsonSerializer());
        if (!string.IsNullOrWhiteSpace(redis))
        {
            fusion.WithDistributedCache(new RedisCache(new RedisCacheOptions { Configuration = redis }))
                .WithBackplane(new RedisBackplane(new RedisBackplaneOptions { Configuration = redis }));
        }
        services.AddSingleton<IAppCache, FusionAppCache>();
        return services;
    }

    /// <summary>Sağlayıcı ayardan seçilir; migration'lar sağlayıcıya özel projededir.</summary>
    public static void Configure(DbContextOptionsBuilder o, DatabaseOptions db)
    {
        if (string.IsNullOrWhiteSpace(db.ConnectionString))
            throw new InvalidOperationException("Veritabanı bağlantı bilgisi yok (Database:ConnectionString / Database__ConnectionString).");
        _ = db.Provider switch
        {
            DatabaseProvider.MySql => o.UseMySQL(db.ConnectionString, x => x.MigrationsAssembly(db.MigrationsAssembly).MigrationsHistoryTable(db.MigrationsHistoryTable)),
            DatabaseProvider.SqlServer => o.UseSqlServer(db.ConnectionString, x => x.MigrationsAssembly(db.MigrationsAssembly).MigrationsHistoryTable(db.MigrationsHistoryTable)),
            DatabaseProvider.PostgreSql => o.UseNpgsql(db.ConnectionString, x => x.MigrationsAssembly(db.MigrationsAssembly).MigrationsHistoryTable(db.MigrationsHistoryTable)),
            DatabaseProvider.Sqlite => o.UseSqlite(db.ConnectionString),
            _ => throw new InvalidOperationException($"Desteklenmeyen veritabanı: {db.Provider}"),
        };
        o.ReplaceService<IMigrationsAssembly, PrefixedMigrationsAssembly>();
        // farklı önekte anlık görüntü (cost_) ile model (ör. pc_) yalnızca adlarda ayrışır; gerçek eksik migration testlerde yakalanır
        if (db.TablePrefix != DatabaseOptions.DesignPrefix) o.ConfigureWarnings(w => w.Ignore(RelationalEventId.PendingModelChangesWarning));
    }
}
