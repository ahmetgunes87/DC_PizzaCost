using System.Text.Json;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using CostApp.Domain.Planning;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Planning;

/// <summary>Bütçe ve hedefler (şube + ay): ciro, food cost %, satın alma; ay içi ilerleme ve ay sonu tahmini.</summary>
public sealed class BudgetService(IAppDbContext db, ICurrentBranch branch, IClock clock)
{
    /// <summary>Türkiye saatine göre bugün (sunucu UTC çalışabilir).</summary>
    public DateOnly LocalToday => DateOnly.FromDateTime(clock.UtcNow.AddHours(3));

    public async Task<List<object>> ListAsync(string? year, CancellationToken ct)
    {
        var y = year is { Length: 4 } && year.All(char.IsDigit) ? year : LocalToday.Year.ToString(System.Globalization.CultureInfo.InvariantCulture);
        var list = await db.Budgets.AsNoTracking().Where(b => b.BranchId == branch.Id && b.Month.StartsWith(y + "-")).OrderBy(b => b.Month).ToListAsync(ct);
        return [.. list.Select(x => (object)new { month = x.Month, revenue = x.Revenue, foodCostPct = x.FoodCostPct, purchases = x.Purchases })];
    }

    public async Task<Budget> SaveAsync(JsonElement body, CancellationToken ct)
    {
        var month = body.Text("month");
        if (!Budget.IsMonth(month)) throw new DomainException("Ay YYYY-AA biçiminde olmalı");
        var b = await db.Budgets.FirstOrDefaultAsync(x => x.BranchId == branch.Id && x.Month == month, ct);
        if (b is null) db.Budgets.Add(b = Budget.Create(branch.Id, month!));
        b.Set(body.Number("revenue"), body.Number("foodCostPct"), body.Number("purchases"), clock.UtcNow);
        await db.SaveChangesAsync(ct);
        return b;
    }

    public sealed record Target(decimal? Revenue, decimal? FoodCostPct, decimal? Purchases);
    public sealed record Progress(string Month, int DaysInMonth, int Elapsed, Target? Target, decimal Revenue, decimal Cost, decimal? FoodCostPct, decimal Purchases, decimal? ForecastPurchases);

    /// <summary>Alarm değerlendirmesi için ilerleme özeti.</summary>
    public async Task<Progress> ProgressDataAsync(string? month, CancellationToken ct)
    {
        var o = System.Text.Json.JsonSerializer.SerializeToNode(await ProgressAsync(month, ct), Common.Json.Options)!;
        decimal? D(System.Text.Json.Nodes.JsonNode? n) => n is System.Text.Json.Nodes.JsonValue v && v.TryGetValue<decimal>(out var d) ? d : null;
        var t = o["target"];
        return new Progress(o["month"]!.ToString(), (int)D(o["daysInMonth"])!, (int)D(o["elapsed"])!,
            t is null ? null : new Target(D(t["revenue"]), D(t["foodCostPct"]), D(t["purchases"])),
            D(o["actual"]!["revenue"]) ?? 0, D(o["actual"]!["cost"]) ?? 0, D(o["actual"]!["foodCostPct"]), D(o["actual"]!["purchases"]) ?? 0, D(o["forecast"]?["purchases"]));
    }

    /// <summary>Ayın ilerlemesi. Alış tutarı = mal girişi miktarı / paket miktarı × paket fiyatı (KDV hariç).</summary>
    public async Task<object> ProgressAsync(string? month, CancellationToken ct)
    {
        var today = LocalToday;
        var m = Budget.IsMonth(month) ? month! : $"{today:yyyy-MM}";
        var y = int.Parse(m[..4], System.Globalization.CultureInfo.InvariantCulture);
        var mo = int.Parse(m[5..], System.Globalization.CultureInfo.InvariantCulture);
        var days = DateTime.DaysInMonth(y, mo);
        var from = new DateOnly(y, mo, 1);
        var to = new DateOnly(y, mo, days);
        var elapsed = today < from ? 0 : today > to ? days : today.Day;
        var orders = await db.SalesOrders.AsNoTracking().Where(o => o.OrderDate >= from && o.OrderDate <= to).ToListAsync(ct);
        var sales = orders.SelectMany(o => o.Items).GroupBy(i => i.ProductId).Select(g => new
        {
            productId = g.Key, name = g.Max(x => x.ProductName), qty = g.Sum(x => x.Qty), revenue = g.Sum(x => x.Qty * (x.UnitPrice ?? 0)), cost = g.Sum(x => x.Qty * (x.UnitCost ?? 0)),
        }).ToList();
        var buys = await db.StockMovements.AsNoTracking().Where(x => x.MoveType == MoveTypes.Purchase && x.MoveDate >= from && x.MoveDate <= to)
            .Select(x => new { x.IngredientId, x.Qty, x.UnitPrice }).ToListAsync(ct);
        var sizes = await db.Ingredients.AsNoTracking().Select(i => new { i.Id, i.PackageSize }).ToDictionaryAsync(i => i.Id, i => i.PackageSize, ct);
        var purchases = buys.Sum(x => sizes.TryGetValue(x.IngredientId, out var s) && s != 0 ? x.Qty / s * (x.UnitPrice ?? 0) : 0);
        var budget = await db.Budgets.AsNoTracking().FirstOrDefaultAsync(x => x.BranchId == branch.Id && x.Month == m, ct);
        var revenue = sales.Sum(x => x.revenue);
        var cost = sales.Sum(x => x.cost);
        decimal? fc = revenue > 0 ? cost / revenue * 100 : null;
        decimal? scale = elapsed > 0 ? (decimal)days / elapsed : null;
        return new
        {
            month = m, daysInMonth = days, elapsed, salesDays = orders.Select(o => o.OrderDate).Distinct().Count(),
            target = budget is null ? null : new { revenue = budget.Revenue, foodCostPct = budget.FoodCostPct, purchases = budget.Purchases },
            actual = new { revenue, cost, foodCostPct = fc, purchases },
            forecast = scale is null ? null : new { revenue = revenue * scale, purchases = purchases * scale, foodCostPct = fc },
            products = sales,
        };
    }
}
