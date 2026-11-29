using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Organization;

/// <summary>Merkez paneli: şubeler arası karşılaştırma (değerleme istemcide güncel birim maliyetle yapılır).</summary>
public sealed class ReportService(IAppDbContext db, BranchService branches)
{
    public async Task<List<CompareRow>> CompareAsync(string? from, string? to, CancellationToken ct)
    {
        var f = Input.Date(from);
        var t = Input.Date(to);
        if (f > t) throw new DomainException("Başlangıç bitişten sonra olamaz");
        var orders = await db.SalesOrders.IgnoreQueryFilters().AsNoTracking().Where(o => o.OrderDate >= f && o.OrderDate <= t).ToListAsync(ct);
        var moves = await db.StockMovements.IgnoreQueryFilters().AsNoTracking()
            .Where(m => m.MoveDate >= f && m.MoveDate <= t && (m.MoveType == MoveTypes.Waste || m.MoveType == MoveTypes.Count || m.MoveType == MoveTypes.Purchase || m.MoveType == MoveTypes.Transfer))
            .Select(m => new { m.BranchId, m.IngredientId, m.MoveType, m.Qty, m.UnitPrice, m.MoveDate }).ToListAsync(ct);
        return [.. (await branches.ListAsync(ct)).Select(b =>
        {
            var os = orders.Where(o => o.BranchId == b.Id).ToList();
            var items = os.SelectMany(o => o.Items).ToList();
            var ms = moves.Where(m => m.BranchId == b.Id).ToList();
            return new CompareRow(b.Id, b.Name, b.Active, os.Select(o => o.Id).Distinct().Count(), os.Select(o => o.OrderDate).Distinct().Count(),
                items.Sum(i => i.Qty * (i.UnitPrice ?? 0)), items.Sum(i => i.Qty * (i.UnitCost ?? 0)), items.Sum(i => i.Qty),
                ms.Where(m => m.MoveType == MoveTypes.Count).Select(m => m.MoveDate).Distinct().Count(),
                [.. ms.GroupBy(m => m.IngredientId).Select(g => (object)new
                {
                    ingredientId = g.Key, waste = -g.Where(x => x.MoveType == MoveTypes.Waste).Sum(x => x.Qty), loss = -g.Where(x => x.MoveType == MoveTypes.Count).Sum(x => x.Qty),
                    purchased = g.Where(x => x.MoveType == MoveTypes.Purchase).Sum(x => x.Qty),
                    purchaseUnits = g.Where(x => x.MoveType == MoveTypes.Purchase).Sum(x => x.Qty * (x.UnitPrice ?? 0)),
                    transfer = g.Where(x => x.MoveType == MoveTypes.Transfer).Sum(x => x.Qty),
                })]);
        })];
    }

    public sealed record CompareRow(string BranchId, string Name, bool Active, int Orders, int Days, decimal Revenue, decimal Cost, decimal Qty, int Counts, List<object> Ingredients);
}
