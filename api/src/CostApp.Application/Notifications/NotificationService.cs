using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Application.Identity;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Identity;
using CostApp.Domain.Notifications;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Notifications;

public sealed record NotifyPrefs(List<string> Kinds, List<string> Allowed, string EmailMode);

/// <summary>Bildirim listesi, okundu bilgisi ve kişisel bildirim tercihleri.</summary>
public sealed class NotificationService(IAppDbContext db, ICurrentUser me, RoleService roles, IMailSender mail, IClock clock)
{
    public static readonly IReadOnlyList<string> EmailModes = ["off", "instant", "daily", "weekly"];

    /// <summary>Varsayılan rollerin ilk açılıştaki bildirim türleri; diğer roller tümünü alır.</summary>
    private static readonly Dictionary<string, string[]> RoleKinds = new()
    {
        ["admin"] = [.. Notification.Kinds], ["chef"] = [Notification.Price, Notification.FoodCost],
        ["purchasing"] = [Notification.Price, Notification.Stock, Notification.Variance, Notification.Budget],
        ["viewer"] = [Notification.Price, Notification.FoodCost, Notification.Stock, Notification.Variance, Notification.Budget, Notification.Insight],
        ["cashier"] = [],
    };

    /// <summary>Raporları göremeyen rol bildirim almaz; görebilen her türü seçebilir.</summary>
    public static NotifyPrefs PrefsOf(string role, string? raw, RoleCatalog catalog)
    {
        JsonObject? p = null;
        try { p = raw is null ? null : JsonNode.Parse(raw) as JsonObject; } catch (JsonException) { }
        var allowed = catalog.Can(role, Permissions.Reports) ? Notification.Kinds.ToList() : [];
        var source = p?["kinds"] is JsonArray a ? a.Select(x => x?.ToString() ?? "") : RoleKinds.GetValueOrDefault(role, [.. Notification.Kinds]);
        var mode = p?["emailMode"]?.ToString();
        return new NotifyPrefs([.. source.Where(allowed.Contains)], allowed, mode is not null && EmailModes.Contains(mode) ? mode : "off");
    }

    public async Task<object> GetPrefsAsync(CancellationToken ct)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == me.Id, ct);
        var p = PrefsOf(me.Role!, u.NotifyPrefs, await roles.CatalogAsync(ct));
        return new { email = u.Email ?? "", kinds = p.Kinds, allowed = p.Allowed, emailMode = p.EmailMode, smtp = mail.Enabled };
    }

    public async Task<object> SetPrefsAsync(JsonElement body, CancellationToken ct)
    {
        var e = (body.Text("email") ?? "").Trim();
        if (e.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(e, @"^[^\s@]+@[^\s@]+\.[^\s@]+$")) throw new DomainException("Geçersiz e-posta adresi");
        var mode = body.Text("emailMode");
        if (mode is not null && !EmailModes.Contains(mode)) throw new DomainException("Geçersiz e-posta sıklığı");
        if (mode is not null && mode != "off" && e.Length == 0) throw new DomainException("E-posta bildirimi için adres girin");
        var allowed = (await roles.CatalogAsync(ct)).Can(me.Role, Permissions.Reports) ? Notification.Kinds.ToList() : [];
        var kinds = body.Prop("kinds") is { ValueKind: JsonValueKind.Array } k ? k.EnumerateArray().Select(x => x.ToString()) : allowed;
        var prefs = new JsonObject { ["kinds"] = new JsonArray([.. kinds.Where(allowed.Contains).Select(x => (JsonNode)x)]), ["emailMode"] = mode ?? "off" };
        var u = await db.Users.FirstAsync(x => x.Id == me.Id, ct);
        u.SetNotifications(e.Length == 0 ? null : e, prefs.ToJsonString());
        await db.SaveChangesAsync(ct);
        return await GetPrefsAsync(ct);
    }

    public async Task<object> ListAsync(int? limit, CancellationToken ct)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == me.Id, ct);
        var kinds = PrefsOf(me.Role!, u.NotifyPrefs, await roles.CatalogAsync(ct)).Kinds;
        if (kinds.Count == 0) return new { items = Array.Empty<object>(), unread = 0 };
        var lim = Math.Clamp(limit is > 0 ? limit.Value : 40, 1, 200);
        var reads = db.NotificationReads.Where(r => r.UserId == me.Id).Select(r => r.NotificationId);
        var items = await db.Notifications.AsNoTracking().Where(n => kinds.Contains(n.Kind)).OrderByDescending(n => n.At).ThenByDescending(n => n.Id).Take(lim)
            .Select(n => new { n.Id, n.At, n.Kind, n.Severity, n.Title, n.Body, n.Link, Read = reads.Contains(n.Id) }).ToListAsync(ct);
        var since = clock.UtcNow.AddDays(-60);
        var unread = await db.Notifications.CountAsync(n => kinds.Contains(n.Kind) && n.At > since && !reads.Contains(n.Id), ct);
        return new
        {
            items = items.Select(x => new { id = x.Id, at = Input.Iso(x.At), kind = x.Kind, severity = x.Severity, title = x.Title, body = x.Body ?? "", link = x.Link ?? "", read = x.Read }),
            unread,
        };
    }

    public async Task MarkReadAsync(JsonElement body, CancellationToken ct)
    {
        var now = clock.UtcNow;
        var read = await db.NotificationReads.Where(r => r.UserId == me.Id).Select(r => r.NotificationId).ToListAsync(ct);
        IEnumerable<long> ids;
        if (body.Flag("all"))
        {
            var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == me.Id, ct);
            var kinds = PrefsOf(me.Role!, u.NotifyPrefs, await roles.CatalogAsync(ct)).Kinds;
            if (kinds.Count == 0) return;
            ids = await db.Notifications.Where(n => kinds.Contains(n.Kind)).Select(n => n.Id).ToListAsync(ct);
        }
        else
        {
            var want = body.Array("ids").Take(200).Select(x => x.TryGetInt64(out var v) ? v : long.TryParse(x.ToString(), out var s) ? s : 0).ToList();
            ids = await db.Notifications.Where(n => want.Contains(n.Id)).Select(n => n.Id).ToListAsync(ct);
        }
        foreach (var id in ids.Except(read)) db.NotificationReads.Add(NotificationRead.Create(id, me.Id!, now));
        await db.SaveChangesAsync(ct);
    }

    public async Task SendTestMailAsync(CancellationToken ct)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == me.Id, ct);
        if (!mail.Enabled) throw new DomainException("SMTP ayarlı değil (.env: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM)");
        if (string.IsNullOrEmpty(u.Email)) throw new DomainException("Önce e-posta adresinizi kaydedin");
        if (!await mail.SendAsync(u.Email, "Maliyet Yönetimi: deneme e-postası", $"Merhaba {u.DisplayName},\n\nBildirim e-postaları çalışıyor.", ct))
            throw new BadGatewayException("E-posta gönderilemedi; SMTP ayarlarını kontrol edin");
    }
}

public sealed class BadGatewayException(string message) : DomainException(message);
