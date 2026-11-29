using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Inventory;

/// <summary>Stok hareketi türleri.</summary>
public static class MoveTypes
{
    public const string Sale = "sale", Purchase = "purchase", Count = "count", Waste = "waste", Adjust = "adjust", Prep = "prep", Transfer = "transfer";
    public static readonly IReadOnlyList<string> All = [Sale, Purchase, Count, Waste, Adjust, Prep, Transfer];
    /// <summary>Elle eklenebilen türler.</summary>
    public static readonly IReadOnlySet<string> Manual = new HashSet<string> { Purchase, Waste, Adjust };
}

/// <summary>
/// Hammadde stok hareketi (defter kaydı; değiştirilmez, gerekirse silinir). Stok = hareketlerin toplamı.
/// Miktar temel birimde (g, ml, adet); giriş pozitif, çıkış negatif.
/// </summary>
public sealed class StockMovement : Entity<string>, IBranchScoped
{
    public string BranchId { get; private set; } = "";
    public DateOnly MoveDate { get; private set; }
    public string MoveType { get; private set; } = "";
    public string IngredientId { get; private set; } = "";
    public decimal Qty { get; private set; }
    /// <summary>Alışta paket fiyatı (KDV hariç).</summary>
    public decimal? UnitPrice { get; private set; }
    /// <summary>Satış girişinden doğduysa.</summary>
    public string? OrderId { get; private set; }
    public string? Note { get; private set; }
    public string? InvoiceId { get; private set; }
    public string? SupplierId { get; private set; }
    public string? InvoiceNo { get; private set; }
    public DateOnly? InvoiceDate { get; private set; }
    /// <summary>Ürün bazlı firede ürün ve adet.</summary>
    public string? ProductId { get; private set; }
    public decimal? ProductQty { get; private set; }
    /// <summary>Aynı kaydın hareketlerini bağlar (ürün firesi, üretim, transfer).</summary>
    public string? BatchId { get; private set; }
    public DateTime CreatedAt { get; private set; }

    private StockMovement() { }

    private static StockMovement New(string id, string branch, DateOnly date, string type, string ingredientId, decimal qty, DateTime now) =>
        new() { Id = id, BranchId = branch, MoveDate = date, MoveType = type, IngredientId = ingredientId, Qty = qty, CreatedAt = now };

    /// <summary>Elle eklenen hareket: mal girişi (pozitif), fire (negatif), düzeltme.</summary>
    public static StockMovement Manual(string id, string branch, DateOnly date, string type, string ingredientId, decimal qty, decimal? unitPrice,
        string? note, string? supplierId, string? invoiceNo, DateOnly? invoiceDate, string? productId, decimal? productQty, string? batchId, DateTime now)
    {
        if (invoiceDate is { } inv && inv > date) throw new DomainException("Fatura tarihi giriş tarihinden sonra olamaz");
        if (!MoveTypes.Manual.Contains(type)) throw new DomainException($"Bu türde hareket elle eklenemez: {type}");
        if (qty == 0) throw new DomainException("Miktar sıfır olamaz");
        if (type == MoveTypes.Purchase && qty < 0) throw new DomainException("Giriş miktarı pozitif olmalı");
        if (type == MoveTypes.Waste && qty > 0) throw new DomainException("Fire miktarı negatif olmalı");
        var m = New(id, branch, date, type, ingredientId, qty, now);
        m.UnitPrice = unitPrice;
        m.Note = Cut(note, 500);
        if (type == MoveTypes.Purchase) { m.SupplierId = Cut(supplierId, 64); m.InvoiceNo = Cut(invoiceNo, 100); m.InvoiceDate = invoiceDate; }
        if (type == MoveTypes.Waste && !string.IsNullOrEmpty(productId)) { m.ProductId = Cut(productId, 64); m.ProductQty = productQty > 0 ? productQty : null; }
        m.BatchId = Cut(batchId, 64);
        return m;
    }

    /// <summary>Yedekten geri yükleme: alanlar olduğu gibi (tür kuralları uygulanmaz).</summary>
    public static StockMovement Restore(string id, string branch, DateOnly date, string type, string ingredientId, decimal qty, decimal? unitPrice,
        string? note, string? supplierId, string? invoiceNo, DateOnly? invoiceDate, string? productId, decimal? productQty, string? batchId, DateTime now)
    {
        var m = New(id, branch, date, type, ingredientId, qty, now);
        m.UnitPrice = unitPrice; m.Note = Cut(note, 500); m.SupplierId = Cut(supplierId, 64); m.InvoiceNo = Cut(invoiceNo, 100);
        m.InvoiceDate = invoiceDate; m.ProductId = Cut(productId, 64); m.ProductQty = productQty; m.BatchId = Cut(batchId, 64);
        return m;
    }

    /// <summary>Sayım farkı (sayılan − mevcut); fark 0 olsa da kaydedilir (varyans raporu sayılan günü buradan bilir).</summary>
    public static StockMovement Count(string id, string branch, DateOnly date, string ingredientId, decimal diff, string note, DateTime now)
    {
        var m = New(id, branch, date, MoveTypes.Count, ingredientId, diff, now);
        m.Note = Cut(note, 500);
        return m;
    }

    public static StockMovement Sale(string id, string branch, DateOnly date, string ingredientId, decimal consumed, string orderId, DateTime now)
    {
        var m = New(id, branch, date, MoveTypes.Sale, ingredientId, -consumed, now);
        m.OrderId = orderId;
        return m;
    }

    /// <summary>Ara reçete üretiminde kullanılan hammadde.</summary>
    public static StockMovement Prep(string id, string branch, DateOnly date, string ingredientId, decimal used, string? note, string batchId, DateTime now)
    {
        var m = New(id, branch, date, MoveTypes.Prep, ingredientId, -used, now);
        m.Note = Cut(note, 500);
        m.BatchId = batchId;
        return m;
    }

    public static StockMovement Transfer(string id, string branch, DateOnly date, string ingredientId, decimal qty, string note, string batchId, DateTime now)
    {
        var m = New(id, branch, date, MoveTypes.Transfer, ingredientId, qty, now);
        m.Note = Cut(note, 500);
        m.BatchId = batchId;
        return m;
    }

    /// <summary>Satın alma siparişi teslimi veya fatura ile mal girişi.</summary>
    public static StockMovement Received(string id, string branch, DateOnly date, string ingredientId, decimal qty, decimal? packagePrice, string note,
        string? supplierId, string? invoiceId, string? invoiceNo, DateOnly? invoiceDate, DateTime now)
    {
        var m = New(id, branch, date, MoveTypes.Purchase, ingredientId, qty, now);
        m.UnitPrice = packagePrice; m.Note = Cut(note, 500); m.SupplierId = supplierId; m.InvoiceId = invoiceId; m.InvoiceNo = Cut(invoiceNo, 100);
        m.InvoiceDate = invoiceDate;
        return m;
    }

    private static string? Cut(string? v, int max) => string.IsNullOrEmpty(v) ? null : v.Length > max ? v[..max] : v;
}

/// <summary>Stokta takip edilen ara reçetenin hareketi (çıkış biriminde).</summary>
public sealed class SubStockMovement : Entity<string>, IBranchScoped
{
    public static readonly IReadOnlyList<string> Types = ["production", "sale", "use", "count", "waste"];

    public string BranchId { get; private set; } = "";
    public DateOnly MoveDate { get; private set; }
    public string MoveType { get; private set; } = "";
    public string SubRecipeId { get; private set; } = "";
    public decimal Qty { get; private set; }
    public string? OrderId { get; private set; }
    public string? BatchId { get; private set; }
    public string? Note { get; private set; }
    public string? CreatedBy { get; private set; }
    public DateTime CreatedAt { get; private set; }

    private SubStockMovement() { }

    public static SubStockMovement Create(string id, string branch, DateOnly date, string type, string subRecipeId, decimal qty, string? orderId,
        string? batchId, string? note, string? createdBy, DateTime now) => new()
    {
        Id = id, BranchId = branch, MoveDate = date, MoveType = type, SubRecipeId = subRecipeId, Qty = qty, OrderId = orderId, BatchId = batchId,
        Note = string.IsNullOrEmpty(note) ? null : note.Length > 500 ? note[..500] : note,
        CreatedBy = string.IsNullOrEmpty(createdBy) ? null : createdBy.Length > 200 ? createdBy[..200] : createdBy, CreatedAt = now,
    };
}

/// <summary>Şubeye özel minimum (kritik) stok seviyesi.</summary>
public sealed class BranchStockLevel
{
    public string BranchId { get; private set; } = "";
    public string IngredientId { get; private set; } = "";
    public decimal MinStock { get; private set; }

    private BranchStockLevel() { }

    public static BranchStockLevel Create(string branchId, string ingredientId, decimal min) =>
        new() { BranchId = branchId, IngredientId = ingredientId, MinStock = min };

    public void Set(decimal min) => MinStock = min;
}

/// <summary>Sayım şablonu: depodaki raf/bölge sırasına göre hammadde listesi (şube bazında).</summary>
public sealed class CountTemplate : AggregateRoot<string>, IBranchScoped
{
    public string BranchId { get; private set; } = "";
    public string Name { get; private set; } = "";
    public IReadOnlyList<CountTemplateItem> Items { get; private set; } = [];
    public int SortOrder { get; private set; }
    public string? UpdatedBy { get; private set; }
    public DateTime UpdatedAt { get; private set; }

    private CountTemplate() { }

    public static CountTemplate Create(string id, string branch) => new() { Id = id, BranchId = branch };

    public void Update(string? name, IEnumerable<CountTemplateItem>? items, int sortOrder, string? by, DateTime now)
    {
        Name = Guard.Required(name, "Şablon adı gerekli");
        var list = (items ?? []).Take(2000).Where(x => !string.IsNullOrEmpty(x.IngredientId))
            .Select(x => new CountTemplateItem(x.IngredientId.Length > 64 ? x.IngredientId[..64] : x.IngredientId,
                string.IsNullOrEmpty(x.Section) ? null : x.Section.Length > 100 ? x.Section[..100] : x.Section)).ToList();
        if (list.Count == 0) throw new DomainException("Şablonda en az bir hammadde olmalı");
        Items = list;
        SortOrder = sortOrder;
        UpdatedBy = by;
        UpdatedAt = now;
    }
}

public sealed record CountTemplateItem(string IngredientId, string? Section);
