using CostApp.Application.Abstractions;
using Microsoft.AspNetCore.DataProtection;
using CostApp.Application.Notifications;
using CostApp.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace CostApp.Infrastructure.Mail;

/// <summary>
/// Geçerli e-posta ayarlarını bellekte tutar: Ayarlar sayfasındaki kayıt (veritabanı), yoksa SMTP_* ortam değişkenleri.
/// Kayıtta hemen, ayrıca 5 dakikada bir (başka sunucudaki değişiklikler için) yenilenir.
/// </summary>
internal sealed class MailConfigProvider(IServiceScopeFactory scopes, IConfiguration config, ILogger<MailConfigProvider> log) : IMailConfigProvider
{
    private MailConfig? _current;
    private DateTime _loadedAt = DateTime.MinValue;
    private int _reloading;

    public MailConfig? Current
    {
        get
        {
            if (DateTime.UtcNow - _loadedAt > TimeSpan.FromMinutes(5) && Interlocked.Exchange(ref _reloading, 1) == 0)
            {
                if (_loadedAt == DateTime.MinValue) { try { ReloadAsync().GetAwaiter().GetResult(); } finally { _reloading = 0; } }
                else _ = Task.Run(async () => { try { await ReloadAsync(); } finally { _reloading = 0; } });
            }
            return _current;
        }
    }

    public async Task ReloadAsync(CancellationToken ct = default)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<CostAppDbContext>();
            var protector = scope.ServiceProvider.GetRequiredService<ISecretProtector>();
            var s = MailSettingsService.Parse((await db.Documents.AsNoTracking().FirstOrDefaultAsync(d => d.Id == MailSettingsService.Key, ct))?.Json);
            _current = s is { Host.Length: > 0 }
                ? new MailConfig(s.Host, s.Port, s.Security, s.Username, s.PasswordProtected is null ? null : protector.Unprotect(s.PasswordProtected), s.From,
                    s.AppUrl ?? Env("APP_URL"), "settings")
                : FromEnvironment();
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            // veritabanı henüz hazır değilse ortam değişkenleriyle devam
            log.LogDebug("E-posta ayarları okunamadı: {Message}", e.Message);
            _current ??= FromEnvironment();
        }
        _loadedAt = DateTime.UtcNow;
    }

    private string? Env(string key) => config[key] is { Length: > 0 } v ? v : null;

    private MailConfig? FromEnvironment()
    {
        var host = Env("SMTP_HOST") ?? Env("Mail:Host");
        if (host is null) return null;
        var port = int.TryParse(Env("SMTP_PORT"), out var p) ? p : 587;
        var security = Env("SMTP_SECURE") == "true" ? "ssl" : "auto";
        return new MailConfig(host, port, security, Env("SMTP_USER"), Env("SMTP_PASS"), Env("SMTP_FROM"), Env("APP_URL"), "env");
    }
}

/// <summary>ASP.NET Data Protection ile şifreleme; anahtarlar veritabanında (sunucu yeniden başlasa da çözülür).</summary>
internal sealed class DataProtectionSecretProtector(Microsoft.AspNetCore.DataProtection.IDataProtectionProvider provider) : ISecretProtector
{
    private readonly Microsoft.AspNetCore.DataProtection.IDataProtector _p = provider.CreateProtector("CostApp.Secrets.v1");

    public string Protect(string plain) => _p.Protect(plain);

    public string? Unprotect(string protectedText)
    {
        try { return _p.Unprotect(protectedText); }
        catch (System.Security.Cryptography.CryptographicException) { return null; }
    }
}
