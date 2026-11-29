using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using CostApp.Domain.Sales;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Sales;

/// <summary>Satış girişleri ve POS aktarımı (seçili şubede). Tüketim istemcide reçetelerden hesaplanıp gelir ve stoktan düşülür.</summary>
public sealed class OrderService(IAppDbContext db, ICurrentBranch branch, ICurrentUser user, IClock clock)
{
    public sealed record OrderQuery(string? From, string? To, int? Limit);

    public async Task<List<object>> ListAsync(OrderQuery q, CancellationToken ct) => await ListCore(db.SalesOrders.AsNoTracking(), q, ct);

    /// <summary>Tüm şubelerin satış girişleri (yedek için).</summary>
    internal async Task<List<object>> ListAllBranches(CancellationToken ct) =>
        await ListCore(db.SalesOrders.IgnoreQueryFilters().AsNoTracking(), new OrderQuery(null, null, int.MaxValue), ct, withBranch: true);

    private async Task<List<object>> ListCore(IQueryable<SalesOrder> rows, OrderQuery q, CancellationToken ct, bool withBranch = false)
    {
        if (!string.IsNullOrEmpty(q.From)) { var f = Input.Date(q.From); rows = rows.Where(o => o.OrderDate >= f); }
        if (!string.IsNullOrEmpty(q.To)) { var t = Input.Date(q.To); rows = rows.Where(o => o.OrderDate <= t); }
        var limit = q.Limit == int.MaxValue ? int.MaxValue : Input.Limit(q.Limit, 200, 2000);
        var orders = await rows.OrderByDescending(o => o.OrderDate).ThenByDescending(o => o.CreatedAt).Take(limit).ToListAsync(ct);
        if (orders.Count == 0) return [];
        var ids = orders.Select(o => o.Id).ToList();
        var moves = new List<StockMovement>();
        var subMoves = new List<SubStockMovement>();
        foreach (var part in ids.Chunk(500))
        {
            moves.AddRange(await db.StockMovements.IgnoreQueryFilters().AsNoTracking().Where(m => part.Contains(m.OrderId!)).ToListAsync(ct));
            subMoves.AddRange(await db.SubStockMovements.IgnoreQueryFilters().AsNoTracking().Where(m => part.Contains(m.OrderId!)).ToListAsync(ct));
        }
        var mv = moves.ToLookup(m => m.OrderId);
        var smv = subMoves.ToLookup(m => m.OrderId);
        return [.. orders.Select(o =>
        {
            var x = new JsonObject
            {
                ["id"] = o.Id, ["date"] = Input.Iso(o.OrderDate), ["note"] = o.Note ?? "", ["createdAt"] = Input.Iso(o.CreatedAt),
                ["source"] = o.Source, ["sourceRef"] = o.SourceRef ?? "",
                ["items"] = new JsonArray([.. o.Items.Select(i => (JsonNode)ItemJson(i))]),
                ["consumption"] = Json.ToNode(mv[o.Id].Select(m => new { ingredientId = m.IngredientId, qty = -m.Qty }).ToList()),
                ["subConsumption"] = Json.ToNode(smv[o.Id].Select(m => new { subRecipeId = m.SubRecipeId, qty = -m.Qty }).ToList()),
            };
            if (withBranch) x["branchId"] = o.BranchId;
            return (object)x;
        })];
    }

    private static JsonObject ItemJson(SalesOrderItem i)
    {
        var o = new JsonObject
        {
            ["productId"] = i.ProductId, ["productName"] = i.ProductName, ["qty"] = Json.ToNode(i.Qty), ["unitCost"] = Json.ToNode(i.UnitCost),
            ["unitPrice"] = Json.ToNode(i.UnitPrice),
        };
        if (i.ListPrice is not null) o["listPrice"] = Json.ToNode(i.ListPrice);
        if (i.Discount is not null and not 0) o["discount"] = Json.ToNode(i.Discount);
        if (i.CompQty is not null and not 0) o["compQty"] = Json.ToNode(i.CompQty);
        return o;
    }

    public sealed record OrderCreated(string Id, int Movements);

    public async Task<OrderCreated> CreateAsync(JsonElement o, CancellationToken ct)
    {
        Validate(o);
        var r = await CreateCore(o, null, await IngredientIds(ct), await TrackedSubs(ct), branch.Id, ct);
        await db.SaveChangesAsync(ct);
        return r;
    }

    internal static void Validate(JsonElement o)
    {
        var items = o.Array("items").ToList();
        if (o.ValueKind != JsonValueKind.Object || items.Count == 0) throw new DomainException("Satış girişinde ürün yok");
        Input.Date(o.Text("date"));
        if (items.Any(i => i.Number("qty") is null or <= 0)) throw new DomainException("Ürün adedi pozitif olmalı");
    }

    /// <summary>Girişi ve tüketim hareketlerini bağlama ekler. Stokta takip edilen ara reçeteler ara reçete stoğundan düşer.</summary>
    internal async Task<OrderCreated> CreateCore(JsonElement o, string? source, ISet<string> ings, ISet<string> tracked, string branchId, CancellationToken ct)
    {
        var givenId = o.Text("id");
        var id = source is null && givenId is { Length: > 0 and <= 64 } ? givenId : Guid.NewGuid().ToString();
        var d = Input.Date(o.Text("date"));
        var now = clock.UtcNow;
        var items = o.Array("items").Select(i => new SalesOrderItem(Cut(i.Text("productId") ?? "", 64), Input.Str(i.Text("productName"), 200) ?? "?",
            i.Number("qty") ?? 0, i.Number("unitCost"), i.Number("unitPrice"), i.Number("listPrice"), i.Number("discount"), i.Number("compQty")));
        db.SalesOrders.Add(SalesOrder.Create(id, branchId, d, o.Text("note"), source ?? o.Text("source"), o.Text("sourceRef"), items, now));
        var k = 0;
        var moves = 0;
        foreach (var c in o.Array("consumption"))
        {
            var ing = c.Text("ingredientId") ?? "";
            var q = c.Number("qty");
            if (ings.Contains(ing) && q is > 0) { db.StockMovements.Add(StockMovement.Sale(Cut($"{id}_{k}", 64), branchId, d, ing, q.Value, id, now)); moves++; }
            k++;
        }
        k = 0;
        foreach (var c in o.Array("subConsumption"))
        {
            var sub = c.Text("subRecipeId") ?? "";
            var q = c.Number("qty");
            if (tracked.Contains(sub) && q is > 0) { db.SubStockMovements.Add(SubStockMovement.Create(Cut($"{id}_s{k}", 64), branchId, d, "sale", sub, -q.Value, id, null, null, null, now)); moves++; }
            k++;
        }
        return new OrderCreated(id, moves);
    }

    /// <summary>Girişi siler; tüketim hareketleri geri alınır.</summary>
    public async Task DeleteAsync(string id, CancellationToken ct)
    {
        var o = await db.SalesOrders.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("Satış girişi bulunamadı");
        await db.InTransactionAsync(async c => { await RemoveOrder(o, c); return 0; }, ct);
    }

    private async Task RemoveOrder(SalesOrder o, CancellationToken ct)
    {
        await db.StockMovements.IgnoreQueryFilters().Where(m => m.OrderId == o.Id).ExecuteDeleteAsync(ct);
        await db.SubStockMovements.IgnoreQueryFilters().Where(m => m.OrderId == o.Id).ExecuteDeleteAsync(ct);
        db.SalesOrders.Remove(o);
        await db.SaveChangesAsync(ct);
    }

    // ---------------------------------------------------------------- POS
    public async Task<object> PosConfigAsync(CancellationToken ct)
    {
        var maps = await db.PosMappings.AsNoTracking().OrderBy(m => m.PosName).ToListAsync(ct);
        var tpls = await db.PosTemplates.AsNoTracking().OrderBy(t => t.Name).ToListAsync(ct);
        return new
        {
            mappings = maps.Select(x => new { posKey = x.Id, posName = x.PosName, productId = x.ProductId, ignored = x.Ignored, updatedAt = Input.Iso(x.UpdatedAt), updatedBy = x.UpdatedBy ?? "" }),
            templates = tpls.Select(x => new { id = x.Id, name = x.Name, config = SafeParse(x.Config), updatedAt = Input.Iso(x.UpdatedAt) }),
        };
    }

    /// <summary>Verilen günlerde daha önce POS'tan aktarılmış satış girişleri.</summary>
    public async Task<List<object>> PosExistingAsync(string? dates, CancellationToken ct)
    {
        var list = (dates ?? "").Split(',').Where(d => d.Length == 10).Select(d => { try { return (DateOnly?)Input.Date(d); } catch (DomainException) { return null; } })
            .OfType<DateOnly>().Distinct().Take(400).ToList();
        if (list.Count == 0) return [];
        var orders = await db.SalesOrders.AsNoTracking().Where(o => o.Source == "pos" && list.Contains(o.OrderDate)).OrderBy(o => o.OrderDate).ToListAsync(ct);
        return [.. orders.Select(o => (object)new
        {
            id = o.Id, date = Input.Iso(o.OrderDate), sourceRef = o.SourceRef ?? "", createdAt = Input.Iso(o.CreatedAt), items = o.Items.Count, qty = o.Items.Sum(i => i.Qty),
        })];
    }

    /// <summary>POS aktarımı: tek işlemde (isteğe bağlı) aynı günün eski POS girişlerini siler, yenilerini oluşturur, eşleştirmeleri kaydeder.</summary>
    public async Task<(List<OrderCreated> Created, int Removed)> ImportPosAsync(JsonElement body, CancellationToken ct)
    {
        var orders = body.Array("orders").ToList();
        if (orders.Count == 0) throw new DomainException("Aktarılacak satış yok");
        if (orders.Count > 400) throw new DomainException("Tek seferde en çok 400 gün aktarılabilir");
        orders.ForEach(Validate);
        return await db.InTransactionAsync(async c =>
        {
            var removed = 0;
            foreach (var id in body.Array("replaceIds").Take(400).Select(x => x.ToString()))
            {
                var o = await db.SalesOrders.FirstOrDefaultAsync(x => x.Id == id && x.Source == "pos", c);
                if (o is null) continue;
                await RemoveOrder(o, c);
                removed++;
            }
            var ings = await IngredientIds(c);
            var tracked = await TrackedSubs(c);
            var created = new List<OrderCreated>();
            foreach (var o in orders) created.Add(await CreateCore(o, "pos", ings, tracked, branch.Id, c));
            await SaveMappingsCore(body.Array("mappings"), c);
            await db.SaveChangesAsync(c);
            return (created, removed);
        }, ct);
    }

    public async Task SaveMappingsAsync(JsonElement list, CancellationToken ct)
    {
        await SaveMappingsCore(list.Array(), ct);
        await db.SaveChangesAsync(ct);
    }

    private async Task SaveMappingsCore(IEnumerable<JsonElement> list, CancellationToken ct)
    {
        var now = clock.UtcNow;
        foreach (var m in list.Take(5000))
        {
            var key = Input.Str(m.Text("posKey"), 200);
            if (key is null) continue;
            var row = await db.PosMappings.FindAsync([key], ct);
            if (row is null) db.PosMappings.Add(row = PosMapping.Create(key));
            row.Update(m.Text("posName"), m.Text("productId"), m.Flag("ignored"), Input.Str(user.DisplayName, 200), now);
        }
    }

    public async Task DeleteMappingAsync(string key, CancellationToken ct) => await db.PosMappings.Where(m => m.Id == key).ExecuteDeleteAsync(ct);

    public async Task SaveTemplateAsync(string id, JsonElement body, CancellationToken ct)
    {
        var cfg = body.Prop("config") is { } c && c.ValueKind != JsonValueKind.Null ? c.GetRawText() : "{}";
        var t = await db.PosTemplates.FindAsync([id.Length > 64 ? id[..64] : id], ct);
        if (t is null) db.PosTemplates.Add(t = PosTemplate.Create(id));
        t.Update(Input.Str(body.Text("name"), 200), cfg, clock.UtcNow);
        await db.SaveChangesAsync(ct);
    }

    public async Task DeleteTemplateAsync(string id, CancellationToken ct) => await db.PosTemplates.Where(t => t.Id == id).ExecuteDeleteAsync(ct);

    internal async Task<HashSet<string>> IngredientIds(CancellationToken ct) => (await db.Ingredients.Select(i => i.Id).ToListAsync(ct)).ToHashSet();
    internal async Task<HashSet<string>> TrackedSubs(CancellationToken ct) => (await db.SubRecipes.Where(s => s.StockTracked).Select(s => s.Id).ToListAsync(ct)).ToHashSet();

    private static JsonNode SafeParse(string s) { try { return JsonNode.Parse(s) ?? new JsonObject(); } catch (JsonException) { return new JsonObject(); } }
    private static string Cut(string v, int max) => v.Length > max ? v[..max] : v;
}
