using CostApp.Application.Audit;
using CostApp.Application.Catalog;
using CostApp.Application.Data;
using CostApp.Application.Identity;
using CostApp.Application.Organization;
using Microsoft.Extensions.DependencyInjection;

namespace CostApp.Application;

public static class DependencyInjection
{
    /// <summary>Kullanım senaryosu servisleri (uygulama servisleri; her biri bir alanın komut ve sorgularını içerir).</summary>
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddScoped<AuditLog>();
        services.AddScoped<HistoryService>();
        services.AddScoped<RoleService>();
        services.AddScoped<UserService>();
        services.AddScoped<AuthService>();
        services.AddSingleton<LoginThrottle>();
        services.AddScoped<BranchService>();
        services.AddScoped<CollectionRegistry>();
        services.AddScoped<VersionedWriter>();
        services.AddScoped<AppDataService>();
        services.AddScoped<ImageService>();
        foreach (var t in typeof(ICollectionStore).Assembly.GetTypes().Where(t => t is { IsAbstract: false, IsClass: true } && typeof(ICollectionStore).IsAssignableFrom(t)))
            services.AddScoped(typeof(ICollectionStore), t);
        return services;
    }
}
