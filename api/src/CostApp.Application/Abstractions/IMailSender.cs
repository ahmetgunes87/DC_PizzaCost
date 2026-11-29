namespace CostApp.Application.Abstractions;

/// <summary>
/// E-posta (Ayarlar → E-posta veya SMTP_* ortam değişkenleriyle açılır). SMTP_HOST=json iken gönderilmez, test kutusunda birikir.
/// </summary>
public interface IMailSender
{
    bool Enabled { get; }
    Task<bool> SendAsync(string to, string subject, string text, CancellationToken ct = default);
    /// <summary>Gönderir; hata olursa mesajını döndürür (başarılıysa null).</summary>
    Task<string?> TrySendAsync(string to, string subject, string text, CancellationToken ct = default);
    /// <summary>E-postalardaki bağlantılar için uygulama adresi.</summary>
    string? AppUrl { get; }
}

/// <summary>Haftalık içgörü raporu (yapay zeka asistanı uygular).</summary>
public interface IWeeklyReporter
{
    bool Enabled(System.Text.Json.Nodes.JsonObject settings);
    Task<bool> HasReportThisWeekAsync(CancellationToken ct);
    /// <summary>Raporu üretir; bildirim için ilk satırını döndürür.</summary>
    Task<string> CreateAsync(CancellationToken ct);
}
