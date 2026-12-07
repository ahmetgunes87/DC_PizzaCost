using System.Globalization;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Catalog;

namespace CostApp.Application.Catalog;

/// <summary>Domain ↔ JSON biçimi dönüşümleri.</summary>
public static class Mapping
{
    public static string Iso(DateOnly? d) => d?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "";

    public static DateOnly? ParseDate(string? s) =>
        s is { Length: >= 10 } && DateOnly.TryParseExact(s[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    public static LineDto ToDto(this RecipeLine l) => new()
    {
        Id = l.Id, Type = l.Type, RefId = l.RefId, Label = l.Label, Qty = l.Qty, YieldPct = l.YieldPct, Amount = l.Amount,
    };

    public static RecipeLine ToDomain(this LineDto l) => RecipeLine.Create(l.Id, l.Type, l.RefId, l.Label, l.Qty, l.YieldPct, l.Amount);

    public static CardDto? ToDto(this RecipeCard? c) => c is null ? null : new()
    {
        Steps = [.. c.Steps.Select(s => new StepDto { Id = s.Id, Text = s.Text, ImageUrl = s.ImageUrl })],
        PrepMinutes = c.PrepMinutes, CookMinutes = c.CookMinutes, ServiceNote = c.ServiceNote, Description = c.Description,
        DescriptionEn = c.DescriptionEn, NameEn = c.NameEn,
    };

    public static RecipeCard? ToDomain(this CardDto? c) => c is null ? null :
        RecipeCard.Create(c.Steps?.Select(s => new RecipeStep(s.Id ?? "", s.Text, s.ImageUrl)), c.PrepMinutes, c.CookMinutes, c.ServiceNote,
            c.Description, c.DescriptionEn, c.NameEn);

    public static IngredientDto ToDto(this Ingredient x) => new()
    {
        Id = x.Id, Name = x.Name, Group = x.Group, Unit = x.Unit, PackageSize = x.PackageSize, PackagePrice = x.PackagePrice, VatPct = x.VatPct,
        WastePct = x.WastePct, Supplier = x.Supplier ?? "", Notes = x.Notes ?? "", UpdatedAt = Iso(x.UpdatedAt),
        Allergens = x.Allergens, Nutrition = x.Nutrition is { } n ? new NutritionDto { Kcal = n.Kcal, Protein = n.Protein, Fat = n.Fat, Carbs = n.Carbs } : null,
        Barcodes = x.Barcodes,
        PriceHistory = [.. x.PriceHistory.Select(p => new PricePointDto { Date = Iso(p.Date), Price = p.Price, Note = p.Note })],
    };

    public static void Apply(this Ingredient x, IngredientDto d, DateTime now) => x.Update(
        Need(d.Name, "name"), d.Group, d.Unit, d.PackageSize, d.PackagePrice, d.VatPct, d.WastePct, d.Supplier, d.Notes, ParseDate(d.UpdatedAt),
        d.Allergens, d.Nutrition is { } n ? Nutrition.Create(n.Kcal, n.Protein, n.Fat, n.Carbs) : null, d.Barcodes,
        (d.PriceHistory ?? []).Where(p => ParseDate(p.Date) is not null)
            .Select(p => new PricePoint(ParseDate(p.Date)!.Value, p.Price ?? 0, string.IsNullOrEmpty(p.Note) ? null : p.Note.Length > 500 ? p.Note[..500] : p.Note)),
        now);

    public static SubRecipeDto ToDto(this SubRecipe x) => new()
    {
        Id = x.Id, Name = x.Name, YieldQty = x.YieldQty, YieldUnit = x.YieldUnit, CostFactor = x.CostFactor, Notes = x.Notes ?? "",
        Lines = [.. x.Lines.Select(l => l.ToDto())], ImageUrl = x.ImageUrl, Card = x.Card.ToDto(), StockTracked = x.StockTracked ? true : null,
        DeductAt = x.IngredientsAtSale ? "sale" : null,
    };

    public static void Apply(this SubRecipe x, SubRecipeDto d, DateTime now) => x.Update(
        Need(d.Name, "name"), d.YieldQty, d.YieldUnit, d.CostFactor, d.Notes, d.ImageUrl, d.Card.ToDomain(), d.StockTracked == true, d.DeductAt == "sale",
        (d.Lines ?? []).Select(l => l.ToDomain()), now);

    public static ProductDto ToDto(this Product x) => new()
    {
        Id = x.Id, Name = x.Name, Portions = x.Portions, Notes = x.Notes ?? "", Lines = [.. x.Lines.Select(l => l.ToDto())],
        ImageUrl = x.ImageUrl, Archived = x.Archived ? true : null, Card = x.Card.ToDto(),
    };

    public static void Apply(this Product x, ProductDto d, DateTime now) => x.Update(
        Need(d.Name, "name"), d.Portions, d.Notes, d.ImageUrl, d.Archived == true, d.Card.ToDomain(), (d.Lines ?? []).Select(l => l.ToDomain()), now);

    public static MenuDto ToDto(this Menu x) => new()
    {
        Id = x.Id, Name = x.Name,
        Categories = [.. x.Categories.Select(c => new MenuCategoryDto
        {
            Id = c.Id, Name = c.Name,
            Items = [.. c.Items.Select(i => new MenuItemDto { ProductId = i.ProductId, Price = i.Price, OldPrice = i.OldPrice, Hidden = i.Hidden ? true : null })],
        })],
    };

    public static void Apply(this Menu x, MenuDto d, int sort, ISet<string> products, ISet<string>? legacyHidden = null) => x.Update(
        Need(d.Name, "name"), sort,
        (d.Categories ?? []).Select(c => new MenuCategory(Cut(c.Id, 64), Cut(c.Name, 200),
            [.. (c.Items ?? []).Where(i => !string.IsNullOrEmpty(i.ProductId))
                .Select(i => new MenuItem(i.ProductId!, i.Price, i.OldPrice, i.Hidden == true || legacyHidden?.Contains(i.ProductId!) == true))])),
        products);

    public static ToppingDto ToDto(this Topping x) => new()
    {
        Id = x.Id, Name = x.Name, Price = x.Price,
        Line = x.Line?.ToDto() ?? new LineDto { Id = $"{x.Id}_l", Type = "ingredient", Label = "", Qty = 0, YieldPct = 100 },
    };

    public static void Apply(this Topping x, ToppingDto d, int sort) => x.Update(Need(d.Name, "name"), d.Price, d.Line?.ToDomain(), sort);

    public static SupplierDto ToDto(this Supplier x) => new() { Id = x.Id, Name = x.Name, Phone = x.Phone, Notes = x.Notes, LeadDays = x.LeadDays };

    public static void Apply(this Supplier x, SupplierDto d, int sort) => x.Update(Need(d.Name, "name"), d.Phone, d.Notes, d.LeadDays, sort);

    public static SupplierItemDto ToDto(this SupplierItem x) => new()
    {
        Id = x.Id, Name = x.Name, IngredientId = x.IngredientId, Date = Iso(x.Date),
        Prices = x.Prices.ToDictionary(p => p.Key, p => (decimal?)p.Value),
    };

    public static ScenarioDto ToDto(this Scenario x) => new()
    {
        Id = x.Id, Name = x.Name, CreatedAt = Iso(x.CreatedAt), Changes = System.Text.Json.Nodes.JsonNode.Parse(x.ChangesJson),
        Price = x.PriceJson is null ? null : System.Text.Json.Nodes.JsonNode.Parse(x.PriceJson),
    };

    public static void Apply(this Scenario x, ScenarioDto d, DateOnly today) => x.Update(
        Need(d.Name, "name"), ParseDate(d.CreatedAt) ?? today, d.Changes?.ToJsonString() ?? "[]", d.Price?.ToJsonString());

    public static string Need(string? v, string field) => string.IsNullOrEmpty(v) ? throw new DomainException($"Eksik alan: {field}") : v;

    private static string Cut(string? v, int max) => v is null ? "" : v.Length > max ? v[..max] : v;
}
