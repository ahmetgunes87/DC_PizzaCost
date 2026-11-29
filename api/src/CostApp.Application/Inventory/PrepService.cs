using System.Text.Json;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Inventory;

/// <summary>Hazırlık planı: satış tahmini, ara reçete stoğu (çıkış biriminde), üretim, sayım, fire.</summary>
public sealed class PrepService(IAppDbContext db, ICurrentBranch branch, ICurrentUser user, IClock clock)
{
    /// <summary>Beklenen satış: hedef günden geriye aynı haftanın günlerinin ortalaması; satış girişi olmayan günler katılmaz.</summary>
    public async Task<object> ForecastAsync(string? date, int? weeks, CancellationToken ct)
    {
        var d = Input.Date(date);
        var w = Math.Clamp(weeks is > 0 ? weeks.Value : 4, 1, 12);
        var days = Enumerable.Range(1, w).Select(k => d.AddDays(-7 * k)).ToList();
        var orders = await db.SalesOrders.AsNoTracking().Where(o => days.Contains(o.OrderDate)).ToListAsync(ct);
        var rows = orders.SelectMany(o => o.Items.Select(i => (o.OrderDate, i))).GroupBy(x => (x.OrderDate, x.i.ProductId))
            .Select(g => (g.Key.OrderDate, g.Key.ProductId, Name: g.Max(x => x.i.ProductName), Qty: g.Sum(x => x.i.Qty))).ToList();
        var withSales = rows.Select(r => Input.Iso(r.OrderDate)).Distinct().Order(StringComparer.Ordinal).ToList();
        var n = withSales.Count;
        return new
        {
            date = Input.Iso(d), weekday = (int)d.DayOfWeek, weeks = w, days = days.Select(Input.Iso), daysWithSales = withSales,
            products = rows.GroupBy(r => r.ProductId).Select(g => new
            {
                productId = g.Key, name = g.First().Name, avg = n > 0 ? g.Sum(x => x.Qty) / n : 0,
                samples = g.ToDictionary(x => Input.Iso(x.OrderDate), x => x.Qty),
            }),
        };
    }

    public async Task<List<object>> StockAsync(CancellationToken ct)
    {
        var rows = await db.SubStockMovements.AsNoTracking().Select(m => new { m.SubRecipeId, m.Qty, m.MoveDate, m.MoveType }).ToListAsync(ct);
        return [.. rows.GroupBy(r => r.SubRecipeId).Select(g => (object)new
        {
            subRecipeId = g.Key, qty = g.Sum(x => x.Qty), lastMove = Input.Iso(g.Max(x => x.MoveDate)),
            lastProduction = g.Any(x => x.MoveType == "production") ? Input.Iso(g.Where(x => x.MoveType == "production").Max(x => x.MoveDate)) : null,
        })];
    }

    public async Task<List<object>> MovesAsync(string? subRecipeId, string? from, string? to, int? limit, CancellationToken ct)
    {
        var rows = db.SubStockMovements.AsNoTracking().AsQueryable();
        if (!string.IsNullOrEmpty(subRecipeId)) rows = rows.Where(m => m.SubRecipeId == subRecipeId);
        if (!string.IsNullOrEmpty(from)) { var f = Input.Date(from); rows = rows.Where(m => m.MoveDate >= f); }
        if (!string.IsNullOrEmpty(to)) { var t = Input.Date(to); rows = rows.Where(m => m.MoveDate <= t); }
        var list = await rows.OrderByDescending(m => m.MoveDate).ThenByDescending(m => m.CreatedAt).Take(Input.Limit(limit, 500, 5000)).ToListAsync(ct);
        return [.. list.Select(m => (object)new
        {
            id = m.Id, date = Input.Iso(m.MoveDate), type = m.MoveType, subRecipeId = m.SubRecipeId, qty = m.Qty, orderId = m.OrderId, batchId = m.BatchId,
            note = m.Note ?? "", createdBy = m.CreatedBy ?? "",
        })];
    }

    /// <summary>Üretim: ara reçete stoğu artar; reçetedeki hammaddeler ('prep') ve takip edilen iç ara reçeteler ('use') düşer.</summary>
    public sealed record ProductionResult(int Produced, int IngredientMoves);

    public async Task<ProductionResult> ProductionAsync(JsonElement body, CancellationToken ct)
    {
        var d = Input.Date(body.Text("date"));
        var items = body.Array("items").ToList();
        if (items.Count == 0) throw new DomainException("Üretim listesi boş");
        var tracked = await Tracked(ct);
        var ings = (await db.Ingredients.Select(i => i.Id).ToListAsync(ct)).ToHashSet();
        var note = Input.Str(body.Text("note"), 500);
        var now = clock.UtcNow;
        var by = Input.Str(user.DisplayName, 200);
        var ingMoves = 0;
        foreach (var it in items)
        {
            var sub = it.Text("subRecipeId") ?? "";
            var q = it.Number("qty");
            if (!tracked.Contains(sub)) throw new DomainException("Bu ara reçete stokta takip edilmiyor (ara reçete sayfasında \"Stokta takip et\")");
            if (q is null or <= 0) throw new DomainException("Üretim miktarı pozitif olmalı");
            var batch = Guid.NewGuid().ToString();
            db.SubStockMovements.Add(SubStockMovement.Create(Guid.NewGuid().ToString(), branch.Id, d, "production", sub, q.Value, null, batch, note, by, now));
            foreach (var c in it.Array("consumption"))
            {
                var ing = c.Text("ingredientId") ?? "";
                if (ings.Contains(ing) && c.Number("qty") is decimal used && used > 0)
                { db.StockMovements.Add(StockMovement.Prep(Guid.NewGuid().ToString(), branch.Id, d, ing, used, note ?? "Ara reçete üretimi", batch, now)); ingMoves++; }
            }
            foreach (var c in it.Array("subConsumption"))
            {
                var inner = c.Text("subRecipeId") ?? "";
                if (tracked.Contains(inner) && inner != sub && c.Number("qty") is decimal used && used > 0)
                    db.SubStockMovements.Add(SubStockMovement.Create(Guid.NewGuid().ToString(), branch.Id, d, "use", inner, -used, null, batch, note, by, now));
            }
        }
        await db.SaveChangesAsync(ct);
        return new ProductionResult(items.Count, ingMoves);
    }

    /// <summary>Ara reçete sayımı (sayılan − mevcut farkı).</summary>
    public async Task<int> CountAsync(JsonElement body, CancellationToken ct)
    {
        var d = Input.Date(body.Text("date"));
        var counts = body.Array("counts").ToList();
        if (counts.Count == 0) throw new DomainException("Sayım listesi boş");
        var tracked = await Tracked(ct);
        var cur = (await db.SubStockMovements.AsNoTracking().Select(m => new { m.SubRecipeId, m.Qty }).ToListAsync(ct))
            .GroupBy(x => x.SubRecipeId).ToDictionary(g => g.Key, g => g.Sum(x => x.Qty));
        var now = clock.UtcNow;
        var n = 0;
        foreach (var c in counts)
        {
            var sub = c.Text("subRecipeId") ?? "";
            if (!tracked.Contains(sub)) continue;
            var counted = c.Number("counted");
            if (counted is null or < 0) throw new DomainException("Sayılan miktar geçersiz");
            db.SubStockMovements.Add(SubStockMovement.Create(Guid.NewGuid().ToString(), branch.Id, d, "count", sub, Math.Round(counted.Value - cur.GetValueOrDefault(sub), 6),
                null, null, Input.Str(body.Text("note"), 500) ?? "Sayım", user.DisplayName, now));
            n++;
        }
        await db.SaveChangesAsync(ct);
        return n;
    }

    public async Task<int> WasteAsync(JsonElement body, CancellationToken ct)
    {
        var d = Input.Date(body.Text("date"));
        var items = body.Array("items").ToList();
        if (items.Count == 0) throw new DomainException("Fire listesi boş");
        var tracked = await Tracked(ct);
        var now = clock.UtcNow;
        foreach (var it in items)
        {
            var sub = it.Text("subRecipeId") ?? "";
            var q = it.Number("qty");
            if (!tracked.Contains(sub)) throw new DomainException("Bu ara reçete stokta takip edilmiyor");
            if (q is null or <= 0) throw new DomainException("Fire miktarı pozitif olmalı");
            db.SubStockMovements.Add(SubStockMovement.Create(Guid.NewGuid().ToString(), branch.Id, d, "waste", sub, -q.Value, null, null, body.Text("note"), user.DisplayName, now));
        }
        await db.SaveChangesAsync(ct);
        return items.Count;
    }

    /// <summary>Hareketi siler; üretimde aynı kaydın hammadde düşümleri de geri alınır.</summary>
    public async Task<int> DeleteMoveAsync(string id, CancellationToken ct)
    {
        var m = await db.SubStockMovements.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("Hareket bulunamadı");
        if (m.OrderId is not null) throw new DomainException("Satış hareketleri satış girişi silinerek geri alınır");
        return await db.InTransactionAsync(async c =>
        {
            var a = m.BatchId is null
                ? await db.SubStockMovements.Where(x => x.Id == id).ExecuteDeleteAsync(c)
                : await db.SubStockMovements.Where(x => x.Id == id || (x.BatchId == m.BatchId && x.OrderId == null)).ExecuteDeleteAsync(c);
            var b = m.BatchId is null ? 0 : await db.StockMovements.Where(x => x.BatchId == m.BatchId && x.MoveType == MoveTypes.Prep).ExecuteDeleteAsync(c);
            return a + b;
        }, ct);
    }

    private async Task<HashSet<string>> Tracked(CancellationToken ct) => (await db.SubRecipes.Where(s => s.StockTracked).Select(s => s.Id).ToListAsync(ct)).ToHashSet();
}
