using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Domain.Abstractions;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Audit;

/// <summary>Ürün ve ara reçete sürüm geçmişi.</summary>
public sealed class HistoryService(IAppDbContext db)
{
    public static readonly IReadOnlySet<string> Collections = new HashSet<string> { "products", "subRecipes" };

    public async Task<List<JsonObject>> ListAsync(string collection, string id, CancellationToken ct)
    {
        if (!Collections.Contains(collection)) throw new DomainException("Bu kayıt türünde sürüm geçmişi yok");
        var q = db.History.AsNoTracking().Where(h => h.Collection == collection && h.EntityId == id);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(h => h.Id).Take(200).ToListAsync(ct);
        var snaps = rows.Select((x, k) => (Version: total - k, Row: x, Snap: JsonNode.Parse(x.Snapshot))).ToList();
        return [.. snaps.Select((x, k) =>
        {
            var prev = k + 1 < snaps.Count ? snaps[k + 1].Snap : null;
            var changes = prev is null ? [] : Diff.Entity(collection, prev, x.Snap);
            return new JsonObject
            {
                ["version"] = x.Version, ["id"] = x.Row.Id, ["at"] = x.Row.At.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"), ["by"] = x.Row.ModifiedBy ?? "",
                ["name"] = x.Snap?["name"]?.DeepClone() ?? "", ["lines"] = (x.Snap?["lines"] as JsonArray)?.Count ?? 0,
                ["changes"] = Common.Json.ToNode(changes.Take(20).ToList()), ["first"] = prev is null && x.Version == 1,
            };
        })];
    }

    public async Task<JsonObject> GetAsync(string collection, string id, long rowId, CancellationToken ct)
    {
        if (!Collections.Contains(collection)) throw new DomainException("Bu kayıt türünde sürüm geçmişi yok");
        var r = await db.History.AsNoTracking().FirstOrDefaultAsync(h => h.Collection == collection && h.EntityId == id && h.Id == rowId, ct)
                ?? throw new NotFoundException("Sürüm bulunamadı");
        return new JsonObject { ["id"] = rowId, ["at"] = r.At.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"), ["by"] = r.ModifiedBy ?? "", ["value"] = JsonNode.Parse(r.Snapshot) };
    }
}
