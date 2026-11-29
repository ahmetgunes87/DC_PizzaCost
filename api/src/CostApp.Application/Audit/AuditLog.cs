using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Audit;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Audit;

/// <summary>Değişiklik geçmişi: kayıt ekleme ve listeleme.</summary>
public sealed class AuditLog(IAppDbContext db, ICurrentUser user, IClock clock)
{
    private static readonly Dictionary<string, string> EntityLabels = new()
    {
        ["ingredients"] = "Hammadde", ["subRecipes"] = "Ara reçete", ["products"] = "Ürün", ["menus"] = "Menü", ["toppings"] = "Topping",
        ["suppliers"] = "Tedarikçi", ["supplierItems"] = "Tedarikçi fiyatı", ["scenarios"] = "Senaryo", ["settings"] = "Ayarlar",
        ["sales"] = "Aylık satış adetleri", ["importIssues"] = "Veri kontrol kayıtları", ["orders"] = "Satış girişi",
        ["purchaseOrders"] = "Satın alma siparişi", ["invoices"] = "Fatura", ["stock"] = "Stok hareketi", ["users"] = "Kullanıcı", ["roles"] = "Rol",
        ["data"] = "Tüm veri",
    };

    public static string EntityLabel(string e) => EntityLabels.GetValueOrDefault(e, e);

    /// <summary>Kaydı bağlama ekler (çağıranın SaveChanges'iyle birlikte yazılır).</summary>
    public void Add(string action, string entity, string? entityId = null, string? entityName = null, IReadOnlyCollection<Change>? changes = null,
        string? userId = null, string? userName = null) =>
        db.AuditLog.Add(AuditEntry.Create(clock.UtcNow, userId ?? user.Id, userName ?? user.AuditName, action, entity, entityId, entityName,
            changes is { Count: > 0 } ? Json.Serialize(changes) : null));

    /// <summary>Kaydı hemen yazar.</summary>
    public async Task WriteAsync(string action, string entity, string? entityId = null, string? entityName = null, IReadOnlyCollection<Change>? changes = null,
        CancellationToken ct = default)
    {
        Add(action, entity, entityId, entityName, changes);
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Bağlama eklenen kayıtları yazar.</summary>
    public Task SaveAsync(CancellationToken ct = default) => db.SaveChangesAsync(ct);

    public sealed record Query(string? Entity, string? EntityId, string? User, string? From, string? To, string? Q, int? Limit);

    public async Task<List<JsonObject>> ListAsync(Query q, CancellationToken ct)
    {
        var rows = db.AuditLog.AsNoTracking().AsQueryable();
        if (!string.IsNullOrEmpty(q.Entity)) rows = rows.Where(r => r.Entity == q.Entity);
        if (!string.IsNullOrEmpty(q.EntityId)) rows = rows.Where(r => r.EntityId == q.EntityId);
        if (!string.IsNullOrEmpty(q.User)) rows = rows.Where(r => r.UserId == q.User);
        if (Catalog.Mapping.ParseDate(q.From) is { } f) { var from = f.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc); rows = rows.Where(r => r.At >= from); }
        if (Catalog.Mapping.ParseDate(q.To) is { } t) { var to = t.ToDateTime(new TimeOnly(23, 59, 59), DateTimeKind.Utc); rows = rows.Where(r => r.At <= to); }
        if (!string.IsNullOrEmpty(q.Q))
        {
            var s = q.Q.Length > 100 ? q.Q[..100] : q.Q;
            rows = rows.Where(r => (r.EntityName != null && r.EntityName.Contains(s)) || (r.UserName != null && r.UserName.Contains(s)) || (r.Changes != null && r.Changes.Contains(s)));
        }
        var limit = Math.Clamp(q.Limit ?? 300, 1, 2000);
        var list = await rows.OrderByDescending(r => r.At).ThenByDescending(r => r.Id).Take(limit).ToListAsync(ct);
        return [.. list.Select(r => new JsonObject
        {
            ["id"] = r.Id, ["at"] = r.At.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"), ["userId"] = r.UserId, ["userName"] = r.UserName, ["action"] = r.Action,
            ["entity"] = r.Entity, ["entityLabel"] = EntityLabel(r.Entity), ["entityId"] = r.EntityId, ["entityName"] = r.EntityName,
            ["changes"] = r.Changes is null ? null : JsonNode.Parse(r.Changes),
        })];
    }
}
