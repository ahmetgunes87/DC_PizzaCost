using System.Text.Json;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using CostApp.Domain.Purchasing;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Purchasing;

/// <summary>Satın alma siparişleri (seçili şubede).</summary>
public sealed class PurchaseService(IAppDbContext db, ICurrentBranch branch, ICurrentUser user, IClock clock)
{
    public static object ToDto(PurchaseOrder o) => new
    {
        id = o.Id, number = o.Number, supplierId = o.SupplierId, supplierName = o.SupplierName ?? "", status = o.Status,
        orderDate = Input.Iso(o.OrderDate), expectedDate = Input.Iso(o.ExpectedDate), receivedDate = Input.Iso(o.ReceivedDate),
        note = o.Note ?? "", createdBy = o.CreatedBy ?? "", createdAt = Input.Iso(o.CreatedAt),
        items = o.Items.Select(i => new { ingredientId = i.IngredientId, name = i.Name, packages = i.Packages, packageSize = i.PackageSize, packagePrice = i.PackagePrice, receivedQty = i.ReceivedQty, note = i.Note }),
    };

    public async Task<List<object>> ListAsync(string? status, int? limit, CancellationToken ct)
    {
        var q = db.PurchaseOrders.AsNoTracking().AsQueryable();
        var list = (status ?? "").Split(',').Where(PurchaseOrder.Statuses.Contains).ToList();
        if (list.Count > 0) q = q.Where(o => list.Contains(o.Status));
        return [.. (await q.OrderByDescending(o => o.CreatedAt).Take(Input.Limit(limit, 200, 1000)).ToListAsync(ct)).Select(ToDto)];
    }

    private async Task<List<PurchaseOrderItem>> Items(JsonElement body, CancellationToken ct)
    {
        var items = body.Array("items").ToList();
        if (items.Count == 0) throw new DomainException("Siparişte kalem yok");
        var ings = (await db.Ingredients.Select(i => i.Id).ToListAsync(ct)).ToHashSet();
        return [.. items.Select(it =>
        {
            var ing = it.Text("ingredientId") ?? "";
            if (!ings.Contains(ing)) throw new DomainException($"Hammadde bulunamadı: {ing}");
            var p = it.Number("packages");
            if (p is null or <= 0) throw new DomainException("Paket adedi pozitif olmalı");
            var size = it.Number("packageSize");
            if (size is null or <= 0) throw new DomainException("Paket boyutu geçersiz");
            return new PurchaseOrderItem(ing, Input.Str(it.Text("name"), 200) ?? "?", p.Value, size.Value, it.Number("packagePrice"), null, Input.Str(it.Text("note"), 300) ?? "");
        })];
    }

    public async Task<PurchaseOrder> CreateAsync(JsonElement body, CancellationToken ct)
    {
        var items = await Items(body, ct);
        return await db.InTransactionAsync(async c =>
        {
            var number = (await db.PurchaseOrders.IgnoreQueryFilters().MaxAsync(o => (int?)o.Number, c) ?? 0) + 1;
            var o = PurchaseOrder.Create(Guid.NewGuid().ToString(), branch.Id, number, body.Text("supplierId"), body.Text("supplierName"), body.Text("status") == PurchaseOrder.Ordered,
                Input.OptDate(body.Text("orderDate")), Input.OptDate(body.Text("expectedDate")), body.Text("note"), user.DisplayName, items, clock.Today, clock.UtcNow);
            db.PurchaseOrders.Add(o);
            await db.SaveChangesAsync(c);
            return o;
        }, ct);
    }

    public async Task<(object Before, PurchaseOrder After, List<PurchaseOrderItem> BeforeItems, string BeforeStatus)> UpdateAsync(string id, JsonElement body, CancellationToken ct)
    {
        var o = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("Sipariş bulunamadı");
        var before = ToDto(o);
        var beforeItems = o.Items.ToList();
        var beforeStatus = o.Status;
        var items = body.Prop("items") is { ValueKind: JsonValueKind.Array } ? await Items(body, ct) : null;
        o.Edit(body.Text("status"), Input.OptDate(body.Text("orderDate")), body.Prop("expectedDate") is not null, Input.OptDate(body.Text("expectedDate")),
            body.Prop("note") is not null, body.Text("note"), items, clock.Today);
        await db.SaveChangesAsync(ct);
        return (before, o, beforeItems, beforeStatus);
    }

    /// <summary>Teslim alma: satırlar 'purchase' stok hareketine dönüşür (fiyat = KDV hariç paket fiyatı).</summary>
    public async Task<(PurchaseOrder Order, int Movements)> ReceiveAsync(string id, JsonElement body, CancellationToken ct)
    {
        var d = Input.Date(body.Text("date"));
        var o = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("Sipariş bulunamadı");
        var lines = body.Array("lines").GroupBy(l => l.Text("ingredientId") ?? "").ToDictionary(g => g.Key, g =>
        {
            var l = g.Last();
            return (l.Number("receivedQty"), l.Prop("packagePrice") is not null, l.Number("packagePrice"));
        });
        var got = o.Receive(d, lines);
        var now = clock.UtcNow;
        var note = $"Sipariş #{o.Number}{(string.IsNullOrEmpty(o.SupplierName) ? "" : $" · {o.SupplierName}")}";
        foreach (var (it, qty) in got)
            db.StockMovements.Add(StockMovement.Received(Guid.NewGuid().ToString(), branch.Id, d, it.IngredientId, qty, it.PackagePrice, note, o.SupplierId, null, null, null, now));
        await db.SaveChangesAsync(ct);
        return (o, got.Count);
    }

    public async Task DeleteAsync(string id, CancellationToken ct)
    {
        var o = await db.PurchaseOrders.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("Sipariş bulunamadı");
        o.EnsureDeletable();
        db.PurchaseOrders.Remove(o);
        await db.SaveChangesAsync(ct);
    }
}
