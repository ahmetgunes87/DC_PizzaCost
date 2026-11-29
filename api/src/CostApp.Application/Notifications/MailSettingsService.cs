using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Audit;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Documents;
using CostApp.Domain.Identity;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Notifications;

/// <summary>
/// Alarm ve bildirim e-postalarının SMTP ayarları (yalnızca yönetici). Veritabanında ayrı belgede durur, /api/data'ya girmez;
/// şifre şifrelenmiş saklanır ve hiçbir zaman geri gönderilmez.
/// </summary>
public sealed class MailSettingsService(IAppDbContext db, ICurrentUser me, ISecretProtector protector, IMailConfigProvider provider, IMailSender mail,
    AuditLog audit, IClock clock)
{
    public const string Key = "mail";
    public static readonly IReadOnlyList<string> Securities = ["auto", "ssl", "starttls", "none"];

    private void RequireAdmin()
    {
        if (me.Role != Role.Admin && me.BaseRole != Role.Admin) throw new ForbiddenException("E-posta ayarlarını yalnızca yöneticiler düzenleyebilir");
    }

    /// <summary>Saklanan ham ayar (şifre şifreli).</summary>
    public sealed record Stored(string Host, int Port, string Security, string? Username, string? PasswordProtected, string? From, string? AppUrl);

    public static Stored? Parse(string? json)
    {
        if (string.IsNullOrEmpty(json)) return null;
        try { return Json.Deserialize<Stored>(json); } catch (JsonException) { return null; }
    }

    public async Task<object> GetAsync(CancellationToken ct)
    {
        RequireAdmin();
        var s = Parse((await db.Documents.AsNoTracking().FirstOrDefaultAsync(d => d.Id == Key, ct))?.Json);
        var cur = provider.Current;
        return new
        {
            host = s?.Host ?? "", port = s?.Port ?? 587, security = s?.Security ?? "auto", username = s?.Username ?? "", from = s?.From ?? "", appUrl = s?.AppUrl ?? "",
            passwordSet = !string.IsNullOrEmpty(s?.PasswordProtected),
            // etkin kaynak: settings (bu ekran) | env (sunucu ortam değişkenleri) | none
            source = cur?.Source ?? "none", envHost = cur?.Source == "env" ? cur.Host : null,
        };
    }

    public async Task<object> SaveAsync(JsonElement b, CancellationToken ct)
    {
        RequireAdmin();
        var host = (b.Text("host") ?? "").Trim();
        var port = (int)(b.Number("port") ?? 587);
        var security = b.Text("security") ?? "auto";
        if (!Securities.Contains(security)) throw new DomainException("Geçersiz bağlantı güvenliği");
        if (host.Length > 200 || host.Contains(' ', StringComparison.Ordinal)) throw new DomainException("Geçersiz sunucu adı");
        if (host.Length > 0 && port is < 1 or > 65535) throw new DomainException("Port 1–65535 arasında olmalı");
        var from = Input.Str(b.Text("from")?.Trim(), 200);
        if (from is not null && !System.Text.RegularExpressions.Regex.IsMatch(from, @"[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+")) throw new DomainException("Gönderen adresi geçersiz");
        var appUrl = Input.Str(b.Text("appUrl")?.Trim().TrimEnd('/'), 300);
        if (appUrl is not null && !Uri.TryCreate(appUrl, UriKind.Absolute, out _)) throw new DomainException("Uygulama adresi geçersiz (ör. https://maliyet.sirketiniz.com)");

        var doc = await db.Documents.FirstOrDefaultAsync(d => d.Id == Key, ct);
        var before = Parse(doc?.Json);
        // şifre: alan gönderilmezse eskisi kalır, boş gönderilirse silinir
        var pw = b.Prop("password") is { ValueKind: JsonValueKind.String } p
            ? (p.GetString() is { Length: > 0 } plain ? protector.Protect(plain) : null)
            : before?.PasswordProtected;
        var next = new Stored(host, port, security, Input.Str(b.Text("username")?.Trim(), 200), pw, from, appUrl);
        var json = Json.Serialize(next);
        if (doc is null) db.Documents.Add(AppDocument.Create(Key, json, clock.UtcNow));
        else doc.Replace(json, clock.UtcNow);

        var changes = new List<Change>();
        void Diff(string f, string? a, string? c) { if ((a ?? "") != (c ?? "")) changes.Add(Change.Of(f, a, c)); }
        Diff("SMTP sunucusu", before?.Host, next.Host);
        Diff("Port", before?.Port.ToString(System.Globalization.CultureInfo.InvariantCulture), next.Port.ToString(System.Globalization.CultureInfo.InvariantCulture));
        Diff("Güvenlik", before?.Security, next.Security);
        Diff("Kullanıcı adı", before?.Username, next.Username);
        Diff("Gönderen", before?.From, next.From);
        Diff("Uygulama adresi", before?.AppUrl, next.AppUrl);
        if (before?.PasswordProtected != next.PasswordProtected) changes.Add(new Change(next.PasswordProtected is null ? "Şifre silindi" : "Şifre değişti"));
        if (changes.Count > 0) audit.Add("update", "settings", Key, "E-posta ayarları", changes);
        await db.SaveChangesAsync(ct);
        await provider.ReloadAsync(ct);
        return await GetAsync(ct);
    }

    public async Task TestAsync(JsonElement b, CancellationToken ct)
    {
        RequireAdmin();
        var to = (b.Text("to") ?? "").Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(to, @"^[^\s@]+@[^\s@]+\.[^\s@]+$")) throw new DomainException("Geçerli bir alıcı adresi girin");
        if (!mail.Enabled) throw new DomainException("E-posta ayarlı değil: önce SMTP sunucusunu kaydedin");
        var err = await mail.TrySendAsync(to, "Maliyet Yönetimi: deneme e-postası", $"Merhaba,\n\nAlarm ve bildirim e-postaları çalışıyor.\n\n— Maliyet Yönetimi", ct);
        if (err is not null) throw new BadGatewayException($"E-posta gönderilemedi: {err}");
    }
}
