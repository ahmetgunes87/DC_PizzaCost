using System.Collections.Concurrent;
using System.Reflection;
using Microsoft.Extensions.DependencyInjection;

namespace CostApp.Application.Messaging;

internal sealed class Dispatcher(IServiceProvider services) : IDispatcher
{
    private static readonly ConcurrentDictionary<(Type, Type), Func<object, object, CancellationToken, Task>> Invokers = new();

    public async Task<TResult> Send<TResult>(ICommand<TResult> command, CancellationToken ct = default) =>
        (TResult)(await Invoke(typeof(ICommandHandler<,>), command, typeof(TResult), ct))!;

    public async Task<TResult> Query<TResult>(IQuery<TResult> query, CancellationToken ct = default) =>
        (TResult)(await Invoke(typeof(IQueryHandler<,>), query, typeof(TResult), ct))!;

    private async Task<object?> Invoke(Type open, object request, Type result, CancellationToken ct)
    {
        var handlerType = open.MakeGenericType(request.GetType(), result);
        var handler = services.GetRequiredService(handlerType);
        var invoke = Invokers.GetOrAdd((handlerType, result), static key =>
        {
            var method = key.Item1.GetMethod("Handle")!;
            return (h, r, c) => (Task)method.Invoke(h, [r, c])!;
        });
        var task = invoke(handler, request, ct);
        await task.ConfigureAwait(false);
        return task.GetType().GetProperty("Result")!.GetValue(task);
    }
}

public static class MessagingRegistration
{
    /// <summary>Verilen derlemelerdeki tüm komut/sorgu işleyicilerini kaydeder.</summary>
    public static IServiceCollection AddMessaging(this IServiceCollection services, params Assembly[] assemblies)
    {
        services.AddScoped<IDispatcher, Dispatcher>();
        foreach (var type in assemblies.SelectMany(a => a.GetTypes()).Where(t => t is { IsAbstract: false, IsInterface: false }))
        {
            foreach (var i in type.GetInterfaces().Where(i => i.IsGenericType &&
                         (i.GetGenericTypeDefinition() == typeof(ICommandHandler<,>) || i.GetGenericTypeDefinition() == typeof(IQueryHandler<,>))))
            {
                services.AddScoped(i, type);
            }
        }
        return services;
    }
}
