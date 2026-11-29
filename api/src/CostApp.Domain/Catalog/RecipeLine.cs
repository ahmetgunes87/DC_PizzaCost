using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Catalog;

/// <summary>Reçete satırı (değer nesnesi): hammadde, ara reçete, ürün veya sabit tutar.</summary>
public sealed record RecipeLine(string Id, string Type, string? RefId, string Label, decimal Qty, decimal YieldPct, decimal? Amount)
{
    public static readonly IReadOnlySet<string> Types = new HashSet<string> { "ingredient", "sub", "product", "fixed" };

    public static RecipeLine Create(string? id, string? type, string? refId, string? label, decimal? qty, decimal? yieldPct, decimal? amount)
    {
        if (type is null || !Types.Contains(type)) throw new DomainException($"Geçersiz satır türü: {type}");
        return new RecipeLine(Cut(id, 64) ?? "", type, Cut(refId, 64), Cut(label, 200) ?? "", qty ?? 0, yieldPct ?? 100,
            type == "fixed" ? amount ?? 0 : null);
    }

    private static string? Cut(string? v, int max) => v is null ? null : v.Length > max ? v[..max] : v;
}
