using CostApp.Application.Notifications;

namespace CostApp.Api.Infrastructure;

/// <summary>
/// Değişiklikten 2 sn sonra (arka arkaya gelenler birleşir) ve 15 dakikada bir alarm değerlendirmesi;
/// 15 dakikada bir haftalık içgörü raporu ve e-posta özetleri. ALERTS=off ile kapanır.
/// </summary>
internal sealed class AlertScheduler(IServiceScopeFactory scopes, IConfiguration config, ILogger<AlertScheduler> log) : BackgroundService
{
    private readonly SemaphoreSlim _signal = new(0);
    private readonly SemaphoreSlim _running = new(1, 1);
    private int _pending;

    public bool Disabled => config["ALERTS"] == "off";

    /// <summary>Değişiklik yapan başarılı istekten sonra çağrılır.</summary>
    public void Schedule()
    {
        if (Disabled) return;
        if (Interlocked.Exchange(ref _pending, 1) == 0) _signal.Release();
    }

    /// <summary>Hemen değerlendirir (yönetim ekranındaki "şimdi çalıştır").</summary>
    public async Task<int> RunNowAsync(CancellationToken ct)
    {
        await _running.WaitAsync(ct);
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            return (await scope.ServiceProvider.GetRequiredService<AlertService>().EvaluateAsync(ct)).Count;
        }
        finally { _running.Release(); }
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (Disabled) return;
        Schedule();
        var lastLoop = DateTime.MinValue;
        while (!stop.IsCancellationRequested)
        {
            var periodic = DateTime.UtcNow - lastLoop >= TimeSpan.FromMinutes(15);
            if (!periodic)
            {
                var wait = TimeSpan.FromMinutes(15) - (DateTime.UtcNow - lastLoop);
                if (await _signal.WaitAsync(wait, stop)) await Task.Delay(2000, stop);
            }
            Interlocked.Exchange(ref _pending, 0);
            try { await RunNowAsync(stop); }
            catch (Exception e) when (!stop.IsCancellationRequested) { log.LogError("[alarm] değerlendirme hatası: {Message}", e.GetBaseException().Message); }
            if (periodic || DateTime.UtcNow - lastLoop >= TimeSpan.FromMinutes(15))
            {
                lastLoop = DateTime.UtcNow;
                await using var scope = scopes.CreateAsyncScope();
                var alerts = scope.ServiceProvider.GetRequiredService<AlertService>();
                try { await alerts.WeeklyReportsAsync(stop); } catch (Exception e) when (!stop.IsCancellationRequested) { log.LogError("[asistan] haftalık rapor hatası: {Message}", e.GetBaseException().Message); }
                try { await alerts.SendDigestsAsync(stop); } catch (Exception e) when (!stop.IsCancellationRequested) { log.LogError("[alarm] özet hatası: {Message}", e.GetBaseException().Message); }
            }
        }
    }
}
