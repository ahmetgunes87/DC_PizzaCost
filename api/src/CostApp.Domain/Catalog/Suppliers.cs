using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Catalog;

public sealed class Supplier : AggregateRoot<string>
{
    public string Name { get; private set; } = "";
    public string? Phone { get; private set; }
    public string? Notes { get; private set; }
    /// <summary>Sipariş verildikten sonra teslim süresi (gün).</summary>
    public int? LeadDays { get; private set; }
    public int SortOrder { get; private set; }

    private Supplier() { }

    public static Supplier Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    public void Update(string name, string? phone, string? notes, int? leadDays, int sortOrder)
    {
        Name = Guard.Required(name, "Eksik alan: name");
        Phone = Guard.Optional(phone, 50);
        Notes = string.IsNullOrEmpty(notes) ? null : notes;
        LeadDays = leadDays is >= 0 ? Math.Min(leadDays.Value, 90) : null;
        SortOrder = sortOrder;
    }
}

/// <summary>Tedarikçi fiyat karşılaştırma satırı: bir ürünün tedarikçilere göre fiyatları.</summary>
public sealed class SupplierItem : AggregateRoot<string>
{
    public string Name { get; private set; } = "";
    public string? IngredientId { get; private set; }
    public DateOnly? Date { get; private set; }
    public int SortOrder { get; private set; }
    /// <summary>tedarikçiId → fiyat.</summary>
    public Dictionary<string, decimal> Prices { get; private set; } = [];

    private SupplierItem() { }

    public static SupplierItem Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    public void Update(string name, string? ingredientId, DateOnly? date, int sortOrder, IReadOnlyDictionary<string, decimal> prices, ISet<string> suppliers)
    {
        Name = Guard.Required(name, "Eksik alan: name", 300);
        IngredientId = string.IsNullOrEmpty(ingredientId) ? null : ingredientId;
        Date = date;
        SortOrder = sortOrder;
        Prices = prices.Where(p => suppliers.Contains(p.Key) && p.Value > 0).ToDictionary(p => p.Key, p => p.Value);
    }

    public void UnlinkIngredient() => IngredientId = null;
}

/// <summary>Fiyat simülasyonu senaryosu (hammadde zammı veya satış fiyatı zammı kuralları).</summary>
public sealed class Scenario : AggregateRoot<string>
{
    public string Name { get; private set; } = "";
    public DateOnly CreatedAt { get; private set; }
    /// <summary>Hammadde değişiklikleri (JSON dizi).</summary>
    public string ChangesJson { get; private set; } = "[]";
    /// <summary>Satış fiyatı senaryosu (JSON), yoksa null.</summary>
    public string? PriceJson { get; private set; }

    private Scenario() { }

    public static Scenario Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    public void Update(string name, DateOnly createdAt, string changesJson, string? priceJson)
    {
        Name = Guard.Required(name, "Eksik alan: name");
        CreatedAt = createdAt;
        ChangesJson = changesJson;
        PriceJson = priceJson;
    }
}
