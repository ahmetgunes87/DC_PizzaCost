using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Catalog;

/// <summary>Reçete satırlarına sahip aggregate'ler için ortak davranış.</summary>
public abstract class RecipeOwner : AggregateRoot<string>
{
    /// <summary>Satırlar sırayla saklanır; her güncellemede liste yenisiyle değiştirilir.</summary>
    public IReadOnlyList<RecipeLine> Lines { get; private set; } = [];

    protected void ReplaceLines(IEnumerable<RecipeLine> lines) => Lines = [.. lines];
}

/// <summary>Ara reçete (sos, hamur …): çıkan miktar ve ek maliyet katsayısı; isteğe bağlı stokta takip edilir.</summary>
public sealed class SubRecipe : RecipeOwner
{
    public string Name { get; private set; } = "";
    public decimal YieldQty { get; private set; } = 1;
    public string YieldUnit { get; private set; } = "g";
    public decimal CostFactor { get; private set; } = 1;
    public string? Notes { get; private set; }
    public string? ImageUrl { get; private set; }
    public RecipeCard? Card { get; private set; }
    public bool StockTracked { get; private set; }
    /// <summary>Stokta takipte: hammaddeler üretimde değil satışta (satılan miktar oranında) düşer.</summary>
    public bool IngredientsAtSale { get; private set; }
    public DateTime ModifiedAt { get; private set; }

    private SubRecipe() { }

    public static SubRecipe Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    public void Update(string name, decimal? yieldQty, string? yieldUnit, decimal? costFactor, string? notes, string? imageUrl, RecipeCard? card,
        bool stockTracked, bool ingredientsAtSale, IEnumerable<RecipeLine> lines, DateTime now)
    {
        Name = Guard.Required(name, "Eksik alan: name");
        YieldQty = yieldQty ?? 1;
        YieldUnit = string.IsNullOrEmpty(yieldUnit) ? "g" : yieldUnit.Length > 20 ? yieldUnit[..20] : yieldUnit;
        CostFactor = costFactor ?? 1;
        Notes = notes;
        ImageUrl = Guard.Optional(imageUrl, 1000);
        Card = card;
        StockTracked = stockTracked;
        IngredientsAtSale = ingredientsAtSale;
        ReplaceLines(lines);
        ModifiedAt = now;
    }
}

/// <summary>Satılan ürün: porsiyon ve reçete; pasif (arşiv) olabilir. Menüde gizleme menü satırındadır.</summary>
public sealed class Product : RecipeOwner
{
    public string Name { get; private set; } = "";
    public decimal Portions { get; private set; } = 1;
    public string? Notes { get; private set; }
    public string? ImageUrl { get; private set; }
    public bool Archived { get; private set; }
    public RecipeCard? Card { get; private set; }
    public DateTime ModifiedAt { get; private set; }

    private Product() { }

    public static Product Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    public void Update(string name, decimal? portions, string? notes, string? imageUrl, bool archived, RecipeCard? card, IEnumerable<RecipeLine> lines, DateTime now)
    {
        Name = Guard.Required(name, "Eksik alan: name");
        Portions = portions ?? 1;
        Notes = notes;
        ImageUrl = Guard.Optional(imageUrl, 1000);
        Archived = archived;
        Card = card;
        ReplaceLines(lines);
        ModifiedAt = now;
    }
}

/// <summary>Ek malzeme (topping): tek reçete satırı ve satış fiyatı.</summary>
public sealed class Topping : RecipeOwner
{
    public string Name { get; private set; } = "";
    public decimal? Price { get; private set; }
    public int SortOrder { get; private set; }

    private Topping() { }

    public static Topping Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    public RecipeLine? Line => Lines.Count > 0 ? Lines[0] : null;

    public void Update(string name, decimal? price, RecipeLine? line, int sortOrder)
    {
        Name = Guard.Required(name, "Eksik alan: name");
        Price = price;
        SortOrder = sortOrder;
        ReplaceLines(line is null ? [] : [line]);
    }
}
