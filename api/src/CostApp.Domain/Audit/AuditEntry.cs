using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Audit;

/// <summary>Değişiklik kaydı: kim, ne zaman, hangi kayıt, eski → yeni.</summary>
public sealed class AuditEntry : Entity<long>
{
    public DateTime At { get; private set; }
    public string? UserId { get; private set; }
    public string? UserName { get; private set; }
    public string Action { get; private set; } = "";
    public string Entity { get; private set; } = "";
    public string? EntityId { get; private set; }
    public string? EntityName { get; private set; }
    /// <summary>[{ f, from?, to? }] (JSON) veya null.</summary>
    public string? Changes { get; private set; }

    private AuditEntry() { }

    public static AuditEntry Create(DateTime at, string? userId, string? userName, string action, string entity, string? entityId, string? entityName, string? changesJson) => new()
    {
        At = at, UserId = userId, UserName = userName, Action = action, Entity = entity, EntityId = entityId,
        EntityName = entityName is { Length: > 300 } ? entityName[..300] : entityName, Changes = changesJson,
    };
}

/// <summary>Ürün ve ara reçetede her değişen sürümün görüntüsü (eski reçeteye bakma / geri alma).</summary>
public sealed class HistorySnapshot : Entity<long>
{
    public string Collection { get; private set; } = "";
    public string EntityId { get; private set; } = "";
    public int Version { get; private set; }
    public DateTime At { get; private set; }
    public string? ModifiedBy { get; private set; }
    public string Snapshot { get; private set; } = "";

    private HistorySnapshot() { }

    public static HistorySnapshot Create(string collection, string entityId, int version, DateTime at, string? by, string snapshot) =>
        new() { Collection = collection, EntityId = entityId, Version = version, At = at, ModifiedBy = by, Snapshot = snapshot };
}
