using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Notifications;

/// <summary>Uygulama içi bildirim (alarm). Okundu bilgisi kullanıcı bazındadır.</summary>
public sealed class Notification : Entity<long>
{
    public const string Price = "price", FoodCost = "foodcost", Stock = "stock", Variance = "variance", Budget = "budget", Insight = "insight";
    public static readonly IReadOnlyList<string> Kinds = [Price, FoodCost, Stock, Variance, Budget, Insight];
    public static readonly IReadOnlyDictionary<string, string> KindLabel = new Dictionary<string, string>
    {
        [Price] = "Hammadde zammı", [FoodCost] = "Food cost eşiği", [Stock] = "Düşük stok", [Variance] = "Sayım kaybı", [Budget] = "Bütçe sapması",
        [Insight] = "Haftalık içgörü",
    };

    public DateTime At { get; private set; }
    public string Kind { get; private set; } = "";
    public string Severity { get; private set; } = "";
    public string Title { get; private set; } = "";
    public string? Body { get; private set; }
    public string? Link { get; private set; }

    private Notification() { }

    public static Notification Create(DateTime at, string kind, string severity, string title, string? body, string? link) => new()
    {
        At = at, Kind = kind, Severity = severity, Title = title.Length > 300 ? title[..300] : title, Body = body,
        Link = link is { Length: > 300 } ? link[..300] : link,
    };
}

public sealed class NotificationRead
{
    public long NotificationId { get; private set; }
    public string UserId { get; private set; } = "";
    public DateTime ReadAt { get; private set; }

    private NotificationRead() { }

    public static NotificationRead Create(long notificationId, string userId, DateTime now) => new() { NotificationId = notificationId, UserId = userId, ReadAt = now };
}

/// <summary>Alarm değerlendirmesinin son bilinen durumu (anahtar → değer): yalnızca değişimler bildirim üretir.</summary>
public sealed class AlertState
{
    public string Key { get; private set; } = "";
    public string? Value { get; private set; }
    public DateTime UpdatedAt { get; private set; }

    private AlertState() { }

    public static AlertState Create(string key, string? value, DateTime now) => new() { Key = key, Value = value, UpdatedAt = now };

    public void Set(string? value, DateTime now) { Value = value; UpdatedAt = now; }
}
