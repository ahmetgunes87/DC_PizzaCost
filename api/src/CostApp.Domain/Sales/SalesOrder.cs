using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Sales;

/// <summary>Satış girişi (günlük veya POS aktarımı): satılan ürünler; tüketim stok hareketi olarak düşülür.</summary>
public sealed class SalesOrder : AggregateRoot<string>, IBranchScoped
{
    public static readonly IReadOnlySet<string> Sources = new HashSet<string> { "manual", "pos" };

    public string BranchId { get; private set; } = "";
    public DateOnly OrderDate { get; private set; }
    public string? Note { get; private set; }
    public string Source { get; private set; } = "manual";
    public string? SourceRef { get; private set; }
    public IReadOnlyList<SalesOrderItem> Items { get; private set; } = [];
    public DateTime CreatedAt { get; private set; }

    private SalesOrder() { }

    public static SalesOrder Create(string id, string branch, DateOnly date, string? note, string? source, string? sourceRef, IEnumerable<SalesOrderItem> items, DateTime now)
    {
        var list = items.ToList();
        if (list.Count == 0) throw new DomainException("Satış girişinde ürün yok");
        if (list.Any(i => i.Qty <= 0)) throw new DomainException("Ürün adedi pozitif olmalı");
        return new SalesOrder
        {
            Id = id, BranchId = branch, OrderDate = date, Note = Cut(note, 500), Source = source is not null && Sources.Contains(source) ? source : "manual",
            SourceRef = Cut(sourceRef, 200), Items = list, CreatedAt = now,
        };
    }

    private static string? Cut(string? v, int max) => string.IsNullOrEmpty(v) ? null : v.Length > max ? v[..max] : v;
}

public sealed record SalesOrderItem(string ProductId, string ProductName, decimal Qty, decimal? UnitCost, decimal? UnitPrice, decimal? ListPrice,
    decimal? Discount, decimal? CompQty);

/// <summary>POS ürün adı → menü ürünü eşleştirmesi (sonraki aktarımlarda hatırlanır).</summary>
public sealed class PosMapping : AggregateRoot<string>
{
    public string PosName { get; private set; } = "";
    public string? ProductId { get; private set; }
    public bool Ignored { get; private set; }
    public DateTime UpdatedAt { get; private set; }
    public string? UpdatedBy { get; private set; }

    private PosMapping() { }

    public static PosMapping Create(string key) => new() { Id = key };

    public void Update(string? posName, string? productId, bool ignored, string? by, DateTime now)
    {
        PosName = string.IsNullOrEmpty(posName) ? Id : posName.Length > 200 ? posName[..200] : posName;
        Ignored = ignored;
        ProductId = ignored || string.IsNullOrEmpty(productId) ? null : productId.Length > 64 ? productId[..64] : productId;
        UpdatedBy = by;
        UpdatedAt = now;
    }
}

/// <summary>POS dosya biçimi şablonu (sütun eşleştirmesi; içeriği arayüz tanımlar).</summary>
public sealed class PosTemplate : AggregateRoot<string>
{
    public string Name { get; private set; } = "";
    public string Config { get; private set; } = "{}";
    public DateTime UpdatedAt { get; private set; }

    private PosTemplate() { }

    public static PosTemplate Create(string id) => new() { Id = id.Length > 64 ? id[..64] : id };

    public void Update(string? name, string configJson, DateTime now)
    {
        Name = Guard.Required(name, "Şablon adı gerekli");
        if (configJson.Length > 20000) throw new DomainException("Şablon çok büyük");
        Config = configJson;
        UpdatedAt = now;
    }
}
