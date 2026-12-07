using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace CostApp.Application.Catalog;

// Ön yüzdeki türlerle (src/types.ts) aynı biçim. "Varsa yazılır" alanlar WhenWritingNull ile işaretlidir.

public sealed class LineDto
{
    public string? Id { get; set; }
    public string? Type { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? RefId { get; set; }
    public string? Label { get; set; }
    public decimal? Qty { get; set; }
    public decimal? YieldPct { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public decimal? Amount { get; set; }
}

public sealed class StepDto
{
    public string? Id { get; set; }
    public string? Text { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? ImageUrl { get; set; }
}

public sealed class CardDto
{
    public List<StepDto>? Steps { get; set; }
    public decimal? PrepMinutes { get; set; }
    public decimal? CookMinutes { get; set; }
    public string? ServiceNote { get; set; }
    public string? Description { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? DescriptionEn { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? NameEn { get; set; }
}

public sealed class PricePointDto
{
    public string? Date { get; set; }
    public decimal? Price { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Note { get; set; }
}

public sealed class NutritionDto
{
    public decimal? Kcal { get; set; }
    public decimal? Protein { get; set; }
    public decimal? Fat { get; set; }
    public decimal? Carbs { get; set; }
}

public sealed class IngredientDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public string? Group { get; set; }
    public string? Unit { get; set; }
    public decimal? PackageSize { get; set; }
    public decimal? PackagePrice { get; set; }
    public decimal? VatPct { get; set; }
    public decimal? WastePct { get; set; }
    public string? Supplier { get; set; }
    public string? Notes { get; set; }
    public string? UpdatedAt { get; set; }
    public List<string>? Allergens { get; set; }
    public NutritionDto? Nutrition { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public List<string>? Barcodes { get; set; }
    public List<PricePointDto>? PriceHistory { get; set; }
    /// <summary>Eski yedeklerde: minimum stok hammadde kaydındaydı (artık şubeye özel).</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public decimal? MinStock { get; set; }
}

public sealed class SubRecipeDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public decimal? YieldQty { get; set; }
    public string? YieldUnit { get; set; }
    public decimal? CostFactor { get; set; }
    public string? Notes { get; set; }
    public List<LineDto>? Lines { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? ImageUrl { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public CardDto? Card { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? StockTracked { get; set; }
    /// <summary>"sale": hammaddeler satışta düşer; yoksa üretimde</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? DeductAt { get; set; }
}

public sealed class ProductDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public decimal? Portions { get; set; }
    public string? Notes { get; set; }
    public List<LineDto>? Lines { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? ImageUrl { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? Archived { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public CardDto? Card { get; set; }
    /// <summary>Eski yedeklerde: ürün tüm menülerde gizli (artık menü satırında).</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? HideInMenu { get; set; }
}

public sealed class MenuItemDto
{
    public string? ProductId { get; set; }
    public decimal? Price { get; set; }
    public decimal? OldPrice { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? Hidden { get; set; }
}

public sealed class MenuCategoryDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public List<MenuItemDto>? Items { get; set; }
}

public sealed class MenuDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public List<MenuCategoryDto>? Categories { get; set; }
}

public sealed class ToppingDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public decimal? Price { get; set; }
    public LineDto? Line { get; set; }
}

public sealed class SupplierDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Phone { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Notes { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? LeadDays { get; set; }
}

public sealed class SupplierItemDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public string? IngredientId { get; set; }
    public string? Date { get; set; }
    public Dictionary<string, decimal?>? Prices { get; set; }
}

public sealed class ScenarioDto
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public string? CreatedAt { get; set; }
    public JsonNode? Changes { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public JsonNode? Price { get; set; }
}
