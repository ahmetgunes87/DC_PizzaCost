using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Application.Data;
using CostApp.Application.Organization;
using CostApp.Application.Sales;
using CostApp.Domain.Inventory;
using CostApp.Domain.Organization;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Inventory;

/// <summary>Yedekte stok ve satış verisi (tüm şubeler); eski yedeklerdeki hammadde minimum stoğu şubelere dağıtılır.</summary>
public sealed class InventoryDataSection(IAppDbContext db, OrderService orders, IClock clock) : IDataSection
{
    public async Task ExportAsync(JsonObject target, CancellationToken ct)
    {
        target["salesOrders"] = Json.ToNode(await orders.ListAllBranches(ct));
        var subs = await db.SubStockMovements.IgnoreQueryFilters().AsNoTracking().Where(m => m.OrderId == null).OrderBy(m => m.MoveDate).ThenBy(m => m.CreatedAt).ToListAsync(ct);
        target["subStockMovements"] = Json.ToNode(subs.Select(m => new
        {
            id = m.Id, date = Input.Iso(m.MoveDate), type = m.MoveType, subRecipeId = m.SubRecipeId, qty = m.Qty, batchId = m.BatchId, note = m.Note ?? "",
            createdBy = m.CreatedBy ?? "", branchId = m.BranchId,
        }).ToList());
        var moves = await db.StockMovements.IgnoreQueryFilters().AsNoTracking().Where(m => m.OrderId == null).OrderBy(m => m.MoveDate).ThenBy(m => m.CreatedAt).ToListAsync(ct);
        target["stockMovements"] = Json.ToNode(moves.Select(m => new
        {
            id = m.Id, date = Input.Iso(m.MoveDate), type = m.MoveType, ingredientId = m.IngredientId, qty = m.Qty, unitPrice = m.UnitPrice, note = m.Note ?? "",
            branchId = m.BranchId, supplierId = m.SupplierId, invoiceNo = m.InvoiceNo, invoiceDate = Input.Iso(m.InvoiceDate), productId = m.ProductId,
            productQty = m.ProductQty, batchId = m.BatchId,
        }).ToList());
    }

    public async Task ImportAsync(JsonElement data, CancellationToken ct)
    {
        await db.StockMovements.IgnoreQueryFilters().ExecuteDeleteAsync(ct);
        await db.SubStockMovements.IgnoreQueryFilters().ExecuteDeleteAsync(ct);
        await db.SalesOrders.IgnoreQueryFilters().ExecuteDeleteAsync(ct);
        var ings = (await db.Ingredients.Select(i => i.Id).ToListAsync(ct)).ToHashSet();
        var subIds = (await db.SubRecipes.Select(s => s.Id).ToListAsync(ct)).ToHashSet();
        var sups = (await db.Suppliers.Select(s => s.Id).ToListAsync(ct)).ToHashSet();
        var now = clock.UtcNow;
        string Br(JsonElement x) => x.Text("branchId") is { Length: > 0 } b ? b : Branch.MainId;

        // her kayıt kendi şubesine yazılır (eski yedeklerde şube yoksa ana şube); satışın tüketimi yedekteki haliyle
        foreach (var o in data.Array("salesOrders"))
        {
            var withId = o;
            await orders.CreateCore(withId, null, ings, subIds, Br(o), ct);
        }
        foreach (var m in data.Array("subStockMovements").Where(m => subIds.Contains(m.Text("subRecipeId") ?? "") && m.Text("type") != "sale"))
            db.SubStockMovements.Add(SubStockMovement.Create(m.Text("id") ?? Guid.NewGuid().ToString(), Br(m), Input.Date(m.Text("date")), Input.Str(m.Text("type"), 12) ?? "count",
                m.Text("subRecipeId")!, m.Number("qty") ?? 0, null, m.Text("batchId"), m.Text("note"), m.Text("createdBy"), now));
        foreach (var m in data.Array("stockMovements").Where(m => ings.Contains(m.Text("ingredientId") ?? "") && MoveTypes.All.Contains(m.Text("type") ?? "") && m.Text("type") != MoveTypes.Sale))
        {
            var sup = m.Text("supplierId");
            db.StockMovements.Add(StockMovement.Restore(m.Text("id") ?? Guid.NewGuid().ToString(), Br(m), Input.Date(m.Text("date")), m.Text("type")!, m.Text("ingredientId")!,
                m.Number("qty") ?? 0, m.Number("unitPrice"), m.Text("note"), sup is not null && sups.Contains(sup) ? sup : null, m.Text("invoiceNo"),
                Input.OptDate(m.Text("invoiceDate")), m.Text("productId"), m.Number("productQty"), m.Text("batchId"), now));
        }
        // eski yedeklerde min. stok hammadde kaydındaydı → şubelerde tanımlı değilse her şubeye
        var branchIds = (await db.Branches.Select(b => b.Id).ToListAsync(ct)).Append(Branch.MainId).Distinct().ToList();
        var existing = (await db.BranchStock.Select(s => new { s.BranchId, s.IngredientId }).ToListAsync(ct)).Select(x => (x.BranchId, x.IngredientId)).ToHashSet();
        foreach (var i in data.Array("ingredients").Where(i => i.Number("minStock") is > 0))
            foreach (var b in branchIds.Where(b => !existing.Contains((b, i.Text("id")!))))
                db.BranchStock.Add(BranchStockLevel.Create(b, i.Text("id")!, i.Number("minStock")!.Value));
        await db.SaveChangesAsync(ct);
    }
}

/// <summary>Şubenin kayıtları (stok, satış, sipariş, fatura) varsa şube silinemez.</summary>
public sealed class InventoryBranchUsage(IAppDbContext db) : IBranchUsage
{
    public async Task<int> CountAsync(string branchId, CancellationToken ct) =>
        await db.StockMovements.IgnoreQueryFilters().CountAsync(m => m.BranchId == branchId, ct)
        + await db.SalesOrders.IgnoreQueryFilters().CountAsync(o => o.BranchId == branchId, ct)
        + await db.PurchaseOrders.IgnoreQueryFilters().CountAsync(o => o.BranchId == branchId, ct)
        + await db.Invoices.IgnoreQueryFilters().CountAsync(i => i.BranchId == branchId, ct);
}
