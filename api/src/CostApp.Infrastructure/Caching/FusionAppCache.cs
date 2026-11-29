using CostApp.Application.Abstractions;
using ZiggyCreatures.Caching.Fusion;

namespace CostApp.Infrastructure.Caching;

/// <summary>FusionCache: bellek içi L1; ayarda Redis verilirse dağıtık L2 ve sunucular arası geçersiz kılma (backplane).</summary>
internal sealed class FusionAppCache(IFusionCache cache) : IAppCache
{
    public async Task<T> GetOrSetAsync<T>(string key, Func<CancellationToken, Task<T>> factory, TimeSpan? duration = null,
        IEnumerable<string>? tags = null, CancellationToken ct = default) =>
        await cache.GetOrSetAsync<T>(key, async (_, c) => await factory(c),
            options => { if (duration is { } d) options.SetDuration(d); },
            tags, ct);

    public async Task RemoveAsync(string key, CancellationToken ct = default) => await cache.RemoveAsync(key, token: ct);

    public async Task RemoveByTagAsync(string tag, CancellationToken ct = default) => await cache.RemoveByTagAsync(tag, token: ct);
}
