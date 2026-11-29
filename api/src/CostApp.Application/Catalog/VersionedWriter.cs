using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Audit;
using CostApp.Application.Common;
using CostApp.Application.Data;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Audit;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Catalog;

/// <summary>
/// Sürüm kontrollü kayıt: istemcinin bildiği sürüm güncel değilse 409 (siz düzenlerken başkası değiştirdi);
/// değişiklik listesi geçmişe yazılır, ürün ve ara reçetede sürüm görüntüsü saklanır. Hepsi tek işlemde.
/// </summary>
public sealed class VersionedWriter(IAppDbContext db, CollectionRegistry registry, AuditLog audit, ICurrentUser user, IClock clock, IAppCache cache)
{
    public async Task<int> PutAsync(string collection, string id, JsonElement body, int sort, int? expected, bool force, CancellationToken ct)
    {
        var store = registry.Get(collection);
        var root = await store.FindAsync(id, ct);
        var before = root is null ? null : store.ToJson(root);
        var current = root?.Version ?? 0;
        if (!force && expected is { } e && e != current) throw Conflict(root);

        root = await store.ApplyAsync(root, id, body, sort, ct);
        root.Stamp(user.DisplayName, clock.UtcNow);
        var after = store.ToJson(root);
        var names = collection == "menus" ? await ProductNames(before, after, ct) : null;
        var changes = Diff.Entity(collection, before, after, names);
        var version = current + 1;

        if (HistoryService.Collections.Contains(collection) && (before is null || changes.Count > 0))
        {
            // geçmiş tutulmaya başlamadan önceki hal de ilk sürüm olarak saklanır
            if (before is not null && !await db.History.AnyAsync(h => h.Collection == collection && h.EntityId == id, ct))
                db.History.Add(HistorySnapshot.Create(collection, id, current, root.LastModifiedAt ?? clock.UtcNow, root.LastModifiedBy, before.ToJsonString(Json.Options)));
            db.History.Add(HistorySnapshot.Create(collection, id, version, clock.UtcNow, user.DisplayName, after!.ToJsonString(Json.Options)));
        }
        if (before is null || changes.Count > 0 || force)
        {
            audit.Add(before is null ? "create" : "update", collection, store.IsSingle ? null : id, NameOf(store, after),
                before is null ? null : changes.Count > 0 ? changes : [new Change("Değişiklik yok (üzerine yazıldı)")]);
        }
        await db.SaveChangesAsync(ct);
        await cache.RemoveByTagAsync(AppDataService.Tag, ct);
        return root.Version;
    }

    public async Task DeleteAsync(string collection, string id, int? expected, bool force, CancellationToken ct)
    {
        var store = registry.Get(collection);
        var root = await store.FindAsync(id, ct);
        if (root is null) return;
        if (!force && expected is { } e && e != root.Version) throw Conflict(root);
        var name = NameOf(store, store.ToJson(root)) ?? id;
        await store.RemoveAsync(root, ct);
        audit.Add("delete", collection, id, name);
        await db.SaveChangesAsync(ct);
        await cache.RemoveByTagAsync(AppDataService.Tag, ct);
    }

    private static ConflictException Conflict(IAggregateRoot? row) =>
        new($"Bu kayıt siz düzenlerken {row?.LastModifiedBy ?? "başka bir kullanıcı"} tarafından değiştirildi",
            new { modifiedBy = row?.LastModifiedBy, modifiedAt = row?.LastModifiedAt?.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"), version = row?.Version ?? 0 });

    private static string? NameOf(ICollectionStore store, JsonNode? v) =>
        store.IsSingle ? AuditLog.EntityLabel(store.Name) : v?["name"]?.GetValue<string>();

    private async Task<Dictionary<string, string>> ProductNames(JsonNode? before, JsonNode? after, CancellationToken ct)
    {
        var ids = new[] { before, after }.SelectMany(m => (m?["categories"] as JsonArray ?? []).OfType<JsonObject>())
            .SelectMany(c => (c["items"] as JsonArray ?? []).OfType<JsonObject>()).Select(i => i["productId"]?.GetValue<string>())
            .OfType<string>().Distinct().Take(500).ToList();
        return ids.Count == 0 ? [] : await db.Products.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.Name, ct);
    }
}
