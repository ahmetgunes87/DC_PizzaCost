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
        services.AddScoped<Inventory.StockService>();
        services.AddScoped<Inventory.PrepService>();
        services.AddScoped<Inventory.CountTemplateService>();
        services.AddScoped<Sales.OrderService>();
        services.AddScoped<Purchasing.PurchaseService>();
        services.AddScoped<Purchasing.InvoiceService>();
        services.AddScoped<Planning.BudgetService>();
        services.AddScoped<ReportService>();
        services.AddScoped<Abstractions.BranchOverride>();
        services.AddScoped<Notifications.NotificationService>();
        services.AddScoped<Notifications.AlertService>();
        services.AddScoped<Notifications.MailSettingsService>();
        services.AddScoped<QrMenuService>();
        services.AddScoped<NutritionService>();
        services.AddScoped<Purchasing.InvoiceReader>();
        services.AddScoped<Assistant.AssistantService>();
        services.AddScoped<Abstractions.IWeeklyReporter>(sp => sp.GetRequiredService<Assistant.AssistantService>());
        services.AddScoped<IDataSection, Inventory.InventoryDataSection>();
        services.AddScoped<IBranchUsage, Inventory.InventoryBranchUsage>();
        foreach (var t in typeof(ICollectionStore).Assembly.GetTypes().Where(t => t is { IsAbstract: false, IsClass: true } && typeof(ICollectionStore).IsAssignableFrom(t)))
            services.AddScoped(typeof(ICollectionStore), t);
        return services;
    }
}
