using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Purchasing;

/// <summary>Satın alma siparişi: taslak → verildi → teslim alındı (veya iptal). Teslimde satırlar mal girişine dönüşür.</summary>
public sealed class PurchaseOrder : AggregateRoot<string>, IBranchScoped
{
    public const string Draft = "draft", Ordered = "ordered", Received = "received", Cancelled = "cancelled";
    public static readonly IReadOnlyList<string> Statuses = [Draft, Ordered, Received, Cancelled];
    public static readonly IReadOnlyDictionary<string, string> StatusLabel = new Dictionary<string, string>
        { [Draft] = "Taslak", [Ordered] = "Verildi", [Received] = "Teslim alındı", [Cancelled] = "İptal" };

    public string BranchId { get; private set; } = "";
    public int Number { get; private set; }
    public string? SupplierId { get; private set; }
    public string? SupplierName { get; private set; }
    public string Status { get; private set; } = Draft;
    public DateOnly? OrderDate { get; private set; }
    public DateOnly? ExpectedDate { get; private set; }
    public DateOnly? ReceivedDate { get; private set; }
    public string? Note { get; private set; }
    public string? CreatedBy { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public IReadOnlyList<PurchaseOrderItem> Items { get; private set; } = [];

    private PurchaseOrder() { }

    public static PurchaseOrder Create(string id, string branch, int number, string? supplierId, string? supplierName, bool ordered, DateOnly? orderDate,
        DateOnly? expectedDate, string? note, string? by, IEnumerable<PurchaseOrderItem> items, DateOnly today, DateTime now)
    {
        var o = new PurchaseOrder
        {
            Id = id, BranchId = branch, Number = number, SupplierId = Cut(supplierId, 64), SupplierName = Cut(supplierName, 200),
            Status = ordered ? Ordered : Draft, OrderDate = ordered ? orderDate ?? today : orderDate, ExpectedDate = expectedDate,
            Note = Cut(note, 1000), CreatedBy = Cut(by, 200), CreatedAt = now,
        };
        o.SetItems(items);
        return o;
    }

    public static string Label(string status) => StatusLabel.GetValueOrDefault(status, status);

    private void SetItems(IEnumerable<PurchaseOrderItem> items)
    {
        var list = items.ToList();
        if (list.Count == 0) throw new DomainException("Siparişte kalem yok");
        foreach (var it in list)
        {
            if (it.Packages <= 0) throw new DomainException("Paket adedi pozitif olmalı");
            if (it.PackageSize <= 0) throw new DomainException("Paket boyutu geçersiz");
        }
        Items = list;
    }

    /// <summary>Taslak veya verilmiş siparişi düzenler; durum geçişi: taslak → verildi/iptal, verildi → taslak/iptal.</summary>
    public void Edit(string? status, DateOnly? orderDate, bool hasExpected, DateOnly? expectedDate, bool hasNote, string? note,
        IEnumerable<PurchaseOrderItem>? items, DateOnly today)
    {
        if (Status is Received or Cancelled) throw new DomainException($"{Label(Status)} sipariş değiştirilemez");
        if (!string.IsNullOrEmpty(status) && status != Status)
        {
            var ok = (Status == Draft && status is Ordered or Cancelled) || (Status == Ordered && status is Cancelled or Draft);
            if (!ok) throw new DomainException($"Durum {Label(Status)} → {Label(status)} yapılamaz");
            Status = status;
        }
        OrderDate = Status == Ordered && OrderDate is null ? today : orderDate ?? OrderDate;
        if (hasExpected) ExpectedDate = expectedDate;
        if (hasNote) Note = Cut(note, 1000);
        if (items is not null) SetItems(items);
    }

    /// <summary>Teslim alma: gelen miktar (temel birimde) ve paket fiyatı satır bazında; verilmeyen satır siparişteki gibi gelir.</summary>
    public IReadOnlyList<(PurchaseOrderItem Item, decimal Qty)> Receive(DateOnly date, IReadOnlyDictionary<string, (decimal? Qty, bool HasPrice, decimal? Price)> lines)
    {
        if (Status is not (Ordered or Draft)) throw new DomainException($"{Label(Status)} sipariş teslim alınamaz");
        var result = new List<(PurchaseOrderItem, decimal)>();
        var next = new List<PurchaseOrderItem>();
        foreach (var it in Items)
        {
            var has = lines.TryGetValue(it.IngredientId, out var l);
            var qty = has ? l.Qty ?? -1 : it.Packages * it.PackageSize;
            if (qty < 0) throw new DomainException($"Gelen miktar geçersiz: {it.Name}");
            var price = has && l.HasPrice ? l.Price : it.PackagePrice;
            var received = it with { ReceivedQty = qty, PackagePrice = price };
            next.Add(received);
            if (qty > 0) result.Add((received, qty));
        }
        Items = next;
        Status = Received;
        ReceivedDate = date;
        OrderDate ??= date;
        return result;
    }

    public void EnsureDeletable()
    {
        if (Status == Received) throw new DomainException("Teslim alınmış sipariş silinemez (stok hareketlerini Stok sayfasından düzeltin)");
    }

    public string DisplayName => $"#{Number}{(string.IsNullOrEmpty(SupplierName) ? "" : $" · {SupplierName}")} ({Items.Count} kalem)";

    private static string? Cut(string? v, int max) => string.IsNullOrEmpty(v) ? null : v.Length > max ? v[..max] : v;
}

public sealed record PurchaseOrderItem(string IngredientId, string Name, decimal Packages, decimal PackageSize, decimal? PackagePrice, decimal? ReceivedQty, string Note);
