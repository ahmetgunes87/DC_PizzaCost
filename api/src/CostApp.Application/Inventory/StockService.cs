using System.Text.Json;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Inventory;

/// <summary>Hammadde stoğu (seçili şubede): durum, hareketler, mal girişi/fire, sayım, transfer, varyans, minimum stok.</summary>
public sealed class StockService(IAppDbContext db, ICurrentBranch branch, IClock clock)
{
    private static Guid NewId() => Guid.NewGuid();

    public async Task<List<object>> SummaryAsync(CancellationToken ct)
    {
        var rows = await db.StockMovements.AsNoTracking().Select(m => new { m.IngredientId, m.Qty, m.MoveDate, m.MoveType }).ToListAsync(ct);
        return [.. rows.GroupBy(r => r.IngredientId).Select(g => (object)new
        {
            ingredientId = g.Key, qty = g.Sum(x => x.Qty), lastMove = Input.Iso(g.Max(x => x.MoveDate)),
            soldQty = g.Where(x => x.MoveType == MoveTypes.Sale).Sum(x => -x.Qty), purchasedQty = g.Where(x => x.MoveType == MoveTypes.Purchase).Sum(x => x.Qty),
        })];
    }

    public sealed record MovementQuery(string? IngredientId, string? From, string? To, string? Type, int? Limit);

    public async Task<List<object>> ListAsync(MovementQuery q, CancellationToken ct)
    {
        var rows = db.StockMovements.AsNoTracking().AsQueryable();
        if (!string.IsNullOrEmpty(q.IngredientId)) rows = rows.Where(m => m.IngredientId == q.IngredientId);
        if (!string.IsNullOrEmpty(q.From)) { var f = Input.Date(q.From); rows = rows.Where(m => m.MoveDate >= f); }
        if (!string.IsNullOrEmpty(q.To)) { var t = Input.Date(q.To); rows = rows.Where(m => m.MoveDate <= t); }
        if (!string.IsNullOrEmpty(q.Type))
        {
            if (!MoveTypes.All.Contains(q.Type)) throw new DomainException("Geçersiz hareket türü");
            rows = rows.Where(m => m.MoveType == q.Type);
        }
        var list = await rows.OrderByDescending(m => m.MoveDate).ThenByDescending(m => m.CreatedAt).Take(Input.Limit(q.Limit, 500, 5000)).ToListAsync(ct);
        var orderIds = list.Where(m => m.OrderId != null).Select(m => m.OrderId!).Distinct().ToList();
        var notes = orderIds.Count == 0 ? [] : await db.SalesOrders.AsNoTracking().Where(o => orderIds.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.Note, ct);
        return [.. list.Select(m => (object)new
        {
            id = m.Id, date = Input.Iso(m.MoveDate), type = m.MoveType, ingredientId = m.IngredientId, qty = m.Qty, unitPrice = m.UnitPrice,
            orderId = m.OrderId, note = m.Note ?? (m.OrderId is null ? null : notes.GetValueOrDefault(m.OrderId)) ?? "", invoiceId = m.InvoiceId,
            supplierId = m.SupplierId, invoiceNo = m.InvoiceNo, invoiceDate = Input.Iso(m.InvoiceDate), productId = m.ProductId, productQty = m.ProductQty,
            batchId = m.BatchId,
        })];
    }

    /// <summary>Mal girişi / fire / düzeltme. Mal girişinde tedarikçi ve fatura, ürün bazlı firede ürün ve aynı kaydın BatchId'si gelebilir.</summary>
    public async Task<int> AddAsync(JsonElement body, CancellationToken ct)
    {
        var list = body.ValueKind == JsonValueKind.Array ? body.EnumerateArray().ToList() : [];
        if (list.Count == 0) throw new DomainException("Hareket listesi boş");
        var ings = await IngredientIds(ct);
        var sups = (await db.Suppliers.Select(s => s.Id).ToListAsync(ct)).ToHashSet();
        var now = clock.UtcNow;
        var rows = list.Select(m =>
        {
            var type = m.Text("type") ?? "";
            var supplier = m.Text("supplierId");
            if (type == MoveTypes.Purchase && !string.IsNullOrEmpty(supplier) && !sups.Contains(supplier)) throw new DomainException("Tedarikçi bulunamadı");
            var date = m.Text("date");
            var invDate = m.Text("invoiceDate");
            if (!string.IsNullOrEmpty(invDate) && string.CompareOrdinal(invDate, date) > 0) throw new DomainException("Fatura tarihi giriş tarihinden sonra olamaz");
            if (!MoveTypes.Manual.Contains(type)) throw new DomainException($"Bu türde hareket elle eklenemez: {type}");
            var ing = m.Text("ingredientId") ?? "";
            if (!ings.Contains(ing)) throw new DomainException($"Hammadde bulunamadı: {ing}");
            return StockMovement.Manual(NewId().ToString(), branch.Id, Input.Date(date), type, ing, m.Number("qty") ?? 0, m.Number("unitPrice"), m.Text("note"),
                supplier, m.Text("invoiceNo"), Input.OptDate(invDate), m.Text("productId"), m.Number("productQty"), m.Text("batchId"), now);
        }).ToList();
        db.StockMovements.AddRange(rows);
        await db.SaveChangesAsync(ct);
        return rows.Count;
    }

    /// <summary>Sayım: sayılan ile sistemdeki stok farkı kadar 'count' hareketi.</summary>
    public async Task<int> CountAsync(JsonElement body, CancellationToken ct)
    {
        var counts = body.Array("counts").ToList();
        if (counts.Count == 0) throw new DomainException("Sayım listesi boş");
        var d = Input.Date(body.Text("date"));
        var ings = await IngredientIds(ct);
        var cur = await CurrentQty(ct);
        var now = clock.UtcNow;
        var note = Input.Str(body.Text("note"), 500) ?? "Sayım";
        var rows = new List<StockMovement>();
        foreach (var c in counts)
        {
            var ing = c.Text("ingredientId") ?? "";
            if (!ings.Contains(ing)) continue;
            var counted = c.Number("counted");
            if (counted is null or < 0) throw new DomainException("Sayılan miktar geçersiz");
            rows.Add(StockMovement.Count(NewId().ToString(), branch.Id, d, ing, Math.Round(counted.Value - cur.GetValueOrDefault(ing), 6), note, now));
        }
        db.StockMovements.AddRange(rows);
        await db.SaveChangesAsync(ct);
        return rows.Count;
    }

    public async Task<Dictionary<string, decimal>> CurrentQty(CancellationToken ct) =>
        (await db.StockMovements.AsNoTracking().Select(m => new { m.IngredientId, m.Qty }).ToListAsync(ct))
            .GroupBy(x => x.IngredientId).ToDictionary(g => g.Key, g => g.Sum(x => x.Qty));

    /// <summary>Hareketi siler; ürün firesi/üretim gibi aynı kaydın hareketleri birlikte silinir (transfer hariç).</summary>
    public async Task<int> DeleteMovementAsync(string id, CancellationToken ct)
    {
        var m = await db.StockMovements.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("Hareket bulunamadı");
        if (m.OrderId is not null) throw new DomainException("Satış hareketleri satış girişi silinerek geri alınır");
        if (m.MoveType == MoveTypes.Transfer) throw new DomainException("Transfer hareketleri Transfer listesinden geri alınır");
        return await db.InTransactionAsync(async c =>
        {
            var n = m.BatchId is null
                ? await db.StockMovements.Where(x => x.Id == id).ExecuteDeleteAsync(c)
                : await db.StockMovements.Where(x => x.Id == id || (x.BatchId == m.BatchId && x.OrderId == null && x.MoveType != MoveTypes.Transfer)).ExecuteDeleteAsync(c);
            if (m.BatchId is not null) await db.SubStockMovements.Where(x => x.BatchId == m.BatchId && x.OrderId == null).ExecuteDeleteAsync(c);
            return n;
        }, ct);
    }

    // ---------------------------------------------------------------- transfer
    /// <summary>Bu şubeden başka şubeye: kaynakta −, hedefte + 'transfer' hareketi (aynı BatchId).</summary>
    public sealed record TransferResult(string BatchId, int Items, string To);

    public async Task<TransferResult> TransferAsync(JsonElement body, CancellationToken ct)
    {
        var date = Input.Date(body.Text("date"));
        var to = body.Text("toBranch");
        if (string.IsNullOrEmpty(to) || to == branch.Id) throw new DomainException("Hedef şube seçin (bulunduğunuz şubeden farklı)");
        var items = body.Array("items").ToList();
        if (items.Count == 0) throw new DomainException("Transfer listesi boş");
        var target = await db.Branches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == to, ct);
        if (target is null || !target.Active) throw new DomainException("Hedef şube bulunamadı");
        var source = await db.Branches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == branch.Id, ct);
        var ings = await IngredientIds(ct);
        var batch = NewId().ToString();
        var now = clock.UtcNow;
        var note = Input.Str(body.Text("note"), 400);
        foreach (var it in items)
        {
            var ing = it.Text("ingredientId") ?? "";
            var q = it.Number("qty");
            if (!ings.Contains(ing)) throw new DomainException($"Hammadde bulunamadı: {ing}");
            if (q is null or <= 0) throw new DomainException("Transfer miktarı pozitif olmalı");
            db.StockMovements.Add(StockMovement.Transfer(NewId().ToString(), branch.Id, date, ing, -q.Value, $"→ {target.Name}{(note is null ? "" : $" · {note}")}", batch, now));
            db.StockMovements.Add(StockMovement.Transfer(NewId().ToString(), to, date, ing, q.Value, $"← {source?.Name ?? branch.Id}{(note is null ? "" : $" · {note}")}", batch, now));
        }
        await db.SaveChangesAsync(ct);
        return new TransferResult(batch, items.Count, target.Name);
    }

    public async Task<List<object>> TransfersAsync(int? limit, CancellationToken ct)
    {
        var mine = await db.StockMovements.AsNoTracking().Where(m => m.MoveType == MoveTypes.Transfer).ToListAsync(ct);
        var batches = mine.Select(m => m.BatchId).OfType<string>().Distinct().ToList();
        var others = batches.Count == 0 ? [] : await db.StockMovements.IgnoreQueryFilters().AsNoTracking()
            .Where(m => m.MoveType == MoveTypes.Transfer && batches.Contains(m.BatchId!) && m.BranchId != branch.Id)
            .Select(m => new { m.BatchId, m.BranchId }).ToListAsync(ct);
        return [.. mine.GroupBy(m => m.BatchId ?? "").OrderByDescending(g => g.Min(x => x.CreatedAt)).Take(Input.Limit(limit, 100, 1000)).Select(g => (object)new
        {
            batchId = g.Key, date = Input.Iso(g.Min(x => x.MoveDate)), items = g.Count(), outgoing = g.Any(x => x.Qty < 0),
            otherBranch = others.FirstOrDefault(o => o.BatchId == g.Key)?.BranchId, note = g.Max(x => x.Note) ?? "",
        })];
    }

    /// <summary>Transferi iki şubeden birden geri alır (yalnızca gönderen şube).</summary>
    public async Task<int> DeleteTransferAsync(string batch, CancellationToken ct)
    {
        if (!await db.StockMovements.AnyAsync(m => m.BatchId == batch && m.MoveType == MoveTypes.Transfer && m.Qty < 0, ct))
            throw new NotFoundException("Transfer bulunamadı veya bu şube göndermemiş");
        return await db.StockMovements.IgnoreQueryFilters().Where(m => m.BatchId == batch && m.MoveType == MoveTypes.Transfer).ExecuteDeleteAsync(ct);
    }

    // ---------------------------------------------------------------- varyans
    /// <summary>Sayım yapılan günler (son 60) ve o gün sayılan hammadde sayısı.</summary>
    public sealed record CountDate(string Date, int Items);

    public async Task<List<CountDate>> CountDatesAsync(CancellationToken ct)
    {
        var rows = await db.StockMovements.AsNoTracking().Where(m => m.MoveType == MoveTypes.Count).Select(m => new { m.MoveDate, m.IngredientId }).ToListAsync(ct);
        return [.. rows.GroupBy(r => r.MoveDate).OrderByDescending(g => g.Key).Take(60)
            .Select(g => new CountDate(Input.Iso(g.Key), g.Select(x => x.IngredientId).Distinct().Count()))];
    }

    public sealed record VarianceRow(string IngredientId, decimal Opening, decimal Closing, decimal Purchased, decimal Adjusted, decimal Sold, decimal Wasted,
        decimal Unexplained, bool Counted, bool CountedBefore, string? LastCount);

    /// <summary>
    /// Dönem varyansı: açılış = from günü sonundaki stok, kapanış = to günü sonundaki stok; açıklanamayan kayıp = dönemdeki sayım farklarının eksisi.
    /// </summary>
    public async Task<List<VarianceRow>> VarianceAsync(string? from, string? to, CancellationToken ct)
    {
        var f = Input.Date(from);
        var t = Input.Date(to);
        if (f >= t) throw new DomainException("Kapanış tarihi açılıştan sonra olmalı");
        var rows = await db.StockMovements.AsNoTracking().Where(m => m.MoveDate <= t).Select(m => new { m.IngredientId, m.MoveDate, m.MoveType, m.Qty }).ToListAsync(ct);
        return [.. rows.GroupBy(r => r.IngredientId).Select(g =>
        {
            var period = g.Where(x => x.MoveDate > f).ToList();
            var counts = period.Where(x => x.MoveType == MoveTypes.Count).ToList();
            return new VarianceRow(g.Key, g.Where(x => x.MoveDate <= f).Sum(x => x.Qty), g.Sum(x => x.Qty),
                period.Where(x => x.MoveType == MoveTypes.Purchase).Sum(x => x.Qty),
                period.Where(x => x.MoveType is MoveTypes.Adjust or MoveTypes.Transfer).Sum(x => x.Qty),
                -period.Where(x => x.MoveType is MoveTypes.Sale or MoveTypes.Prep).Sum(x => x.Qty),
                -period.Where(x => x.MoveType == MoveTypes.Waste).Sum(x => x.Qty),
                -counts.Sum(x => x.Qty), counts.Count > 0, g.Any(x => x.MoveDate <= f && x.MoveType == MoveTypes.Count),
                counts.Count > 0 ? Input.Iso(counts.Max(x => x.MoveDate)) : null);
        })];
    }

    /// <summary>Hammadde başına son 7/14/28 günlük tüketim (satış + fire + ara reçete üretimi), temel birimde.</summary>
    public async Task<List<object>> UsageAsync(CancellationToken ct)
    {
        var today = clock.Today;
        var from = today.AddDays(-28);
        var rows = await db.StockMovements.AsNoTracking()
            .Where(m => (m.MoveType == MoveTypes.Sale || m.MoveType == MoveTypes.Waste || m.MoveType == MoveTypes.Prep) && m.MoveDate > from && m.MoveDate <= today)
            .Select(m => new { m.IngredientId, m.MoveDate, m.Qty }).ToListAsync(ct);
        return [.. rows.GroupBy(r => r.IngredientId).Select(g => (object)new
        {
            ingredientId = g.Key, d7 = -g.Where(x => x.MoveDate > today.AddDays(-7)).Sum(x => x.Qty), d14 = -g.Where(x => x.MoveDate > today.AddDays(-14)).Sum(x => x.Qty),
            d28 = -g.Sum(x => x.Qty), firstUse = Input.Iso(g.Min(x => x.MoveDate)),
        })];
    }

    // ---------------------------------------------------------------- minimum stok (şubeye özel)
    public async Task<Dictionary<string, decimal>> MinStocksAsync(string? branchId = null, CancellationToken ct = default)
    {
        var b = branchId ?? branch.Id;
        return await db.BranchStock.AsNoTracking().Where(x => x.BranchId == b).ToDictionaryAsync(x => x.IngredientId, x => x.MinStock, ct);
    }

    public async Task<Dictionary<string, decimal>> SetMinStockAsync(string? ingredientId, JsonElement? value, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(ingredientId)) throw new DomainException("Hammadde gerekli");
        decimal? v = value switch
        {
            null or { ValueKind: JsonValueKind.Null } => null,
            { ValueKind: JsonValueKind.String } s when string.IsNullOrEmpty(s.GetString()) => null,
            { ValueKind: JsonValueKind.Number } n => n.GetDecimal(),
            { ValueKind: JsonValueKind.String } s when decimal.TryParse(s.GetString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) => d,
            _ => throw new DomainException("Geçersiz minimum stok"),
        };
        if (v is < 0) throw new DomainException("Geçersiz minimum stok");
        if (!await db.Ingredients.AnyAsync(i => i.Id == ingredientId, ct)) throw new NotFoundException("Hammadde bulunamadı");
        var row = await db.BranchStock.FindAsync([branch.Id, ingredientId], ct);
        if (v is null or 0) { if (row is not null) db.BranchStock.Remove(row); }
        else if (row is null) db.BranchStock.Add(BranchStockLevel.Create(branch.Id, ingredientId, v.Value));
        else row.Set(v.Value);
        await db.SaveChangesAsync(ct);
        return await MinStocksAsync(ct: ct);
    }

    internal async Task<HashSet<string>> IngredientIds(CancellationToken ct) => (await db.Ingredients.Select(i => i.Id).ToListAsync(ct)).ToHashSet();
}
