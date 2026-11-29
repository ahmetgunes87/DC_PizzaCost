using CostApp.Application.Messaging;
using Microsoft.Extensions.DependencyInjection;

namespace CostApp.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services) =>
        services.AddMessaging(typeof(DependencyInjection).Assembly);
}
