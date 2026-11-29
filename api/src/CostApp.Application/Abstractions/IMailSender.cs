namespace CostApp.Application.Abstractions;

/// <summary>E-posta (SMTP_HOST tanımlıysa açık). SMTP_HOST=json iken gönderilmez, test kutusunda birikir.</summary>
public interface IMailSender
{
    bool Enabled { get; }
    Task<bool> SendAsync(string to, string subject, string text, CancellationToken ct = default);
}

/// <summary>Haftalık içgörü raporu (yapay zeka asistanı uygular).</summary>
public interface IWeeklyReporter
{
    bool Enabled(System.Text.Json.Nodes.JsonObject settings);
    Task<bool> HasReportThisWeekAsync(CancellationToken ct);
    /// <summary>Raporu üretir; bildirim için ilk satırını döndürür.</summary>
    Task<string> CreateAsync(CancellationToken ct);
}
