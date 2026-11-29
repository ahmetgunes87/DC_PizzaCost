namespace CostApp.Application.Abstractions;

/// <summary>
/// Uygulama önbelleği. Okuma modelleri (ör. roller, şubeler, /api/data) etiketlerle saklanır;
/// ilgili aggregate değişince etiket geçersiz kılınır.
/// </summary>
public interface IAppCache
{
    Task<T> GetOrSetAsync<T>(string key, Func<CancellationToken, Task<T>> factory, TimeSpan? duration = null,
        IEnumerable<string>? tags = null, CancellationToken ct = default);

    Task RemoveAsync(string key, CancellationToken ct = default);

    Task RemoveByTagAsync(string tag, CancellationToken ct = default);
}
