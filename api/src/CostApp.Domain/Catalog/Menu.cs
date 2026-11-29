using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Catalog;

/// <summary>Menü: kategoriler ve satış fiyatlı ürün satırları. Gizleme menüye (dolayısıyla şubeye) özeldir.</summary>
public sealed class Menu : AggregateRoot<string>
{
    public string Name { get; private set; } = "";
    public int SortOrder { get; private set; }
    public IReadOnlyList<MenuCategory> Categories { get; private set; } = [];

    private Menu() { }

    public static Menu Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    /// <summary>Kategoriler komple yeniden yazılır; silinmiş ürünlere ait satırlar atılır.</summary>
    public void Update(string name, int sortOrder, IEnumerable<MenuCategory> categories, ISet<string> existingProducts)
    {
        Name = Guard.Required(name, "Eksik alan: name");
        SortOrder = sortOrder;
        Categories = [.. categories.Select(c => c.WithItems(c.Items.Where(i => existingProducts.Contains(i.ProductId))))];
    }

    public IEnumerable<MenuItem> AllItems => Categories.SelectMany(c => c.Items);

    /// <summary>Silinen ürün menüden çıkarılır; değişiklik olduysa true.</summary>
    public bool RemoveProduct(string productId)
    {
        if (!AllItems.Any(i => i.ProductId == productId)) return false;
        Categories = [.. Categories.Select(c => c.WithItems(c.Items.Where(i => i.ProductId != productId)))];
        return true;
    }

    /// <summary>Ürünlerin bu menüdeki görünürlüğünü değiştirir.</summary>
    public void SetHidden(ISet<string> productIds, bool hidden) =>
        Categories = [.. Categories.Select(c => c.WithItems(c.Items.Select(i => productIds.Contains(i.ProductId) ? i with { Hidden = hidden } : i)))];
}

public sealed record MenuCategory(string Id, string Name, IReadOnlyList<MenuItem> Items)
{
    public MenuCategory WithItems(IEnumerable<MenuItem> items) => this with { Items = [.. items] };
}

public sealed record MenuItem(string ProductId, decimal? Price, decimal? OldPrice, bool Hidden);
