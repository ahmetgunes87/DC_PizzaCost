using System.Text.RegularExpressions;
using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Catalog;

/// <summary>Hammadde: paket fiyatı, KDV, fire, alerjen ve besin değeri; fiyat geçmişi aggregate'in parçasıdır.</summary>
public sealed partial class Ingredient : AggregateRoot<string>
{
    public static readonly IReadOnlySet<string> AllergenIds = new HashSet<string>
        { "gluten", "crustacean", "egg", "fish", "peanut", "soy", "milk", "nuts", "celery", "mustard", "sesame", "sulphite", "lupin", "mollusc" };

    public string Name { get; private set; } = "";
    public string Group { get; private set; } = "Diğer";
    public string Unit { get; private set; } = "g";
    public decimal PackageSize { get; private set; } = 1000;
    public decimal PackagePrice { get; private set; }
    public decimal VatPct { get; private set; }
    public decimal WastePct { get; private set; }
    public string? Supplier { get; private set; }
    public string? Notes { get; private set; }
    public DateOnly? UpdatedAt { get; private set; }
    public List<string>? Allergens { get; private set; }
    public Nutrition? Nutrition { get; private set; }
    public List<string>? Barcodes { get; private set; }
    public DateTime ModifiedAt { get; private set; }
    public IReadOnlyList<PricePoint> PriceHistory { get; private set; } = [];

    private Ingredient() { }

    public static Ingredient Create(string id) => new() { Id = Guard.Required(id, "Eksik alan: id", 64) };

    public void Update(string name, string? group, string? unit, decimal? packageSize, decimal? packagePrice, decimal? vatPct, decimal? wastePct,
        string? supplier, string? notes, DateOnly? updatedAt, IEnumerable<string>? allergens, Nutrition? nutrition, IEnumerable<string>? barcodes,
        IEnumerable<PricePoint> priceHistory, DateTime now)
    {
        Name = Guard.Required(name, "Eksik alan: name");
        Group = Cut(string.IsNullOrEmpty(group) ? "Diğer" : group, 100);
        Unit = Cut(string.IsNullOrEmpty(unit) ? "g" : unit, 20);
        PackageSize = packageSize ?? 1;
        PackagePrice = packagePrice ?? 0;
        VatPct = vatPct ?? 0;
        WastePct = wastePct ?? 0;
        Supplier = supplier is null ? null : Cut(supplier, 200);
        Notes = notes;
        UpdatedAt = updatedAt;
        Allergens = allergens is null ? null : [.. allergens.Where(AllergenIds.Contains).Distinct()];
        Nutrition = nutrition?.IsEmpty == true ? null : nutrition;
        Barcodes = CleanBarcodes(barcodes);
        PriceHistory = [.. priceHistory];
        ModifiedAt = now;
    }

    /// <summary>Barkod: yalnızca rakam/harf (EAN, UPC, iç kod), en çok 20 adet.</summary>
    private static List<string>? CleanBarcodes(IEnumerable<string>? list)
    {
        if (list is null) return null;
        var clean = list.Select(x => WhiteSpace().Replace(x?.Trim() ?? "", "")).Where(x => BarcodeRe().IsMatch(x)).Distinct().Take(20).ToList();
        return clean.Count > 0 ? clean : null;
    }

    private static string Cut(string v, int max) => v.Length > max ? v[..max] : v;

    [GeneratedRegex(@"\s+")] private static partial Regex WhiteSpace();
    [GeneratedRegex(@"^[0-9A-Za-z\-.]{3,40}$")] private static partial Regex BarcodeRe();
}

/// <summary>Fiyat geçmişindeki bir kayıt.</summary>
public sealed record PricePoint(DateOnly Date, decimal Price, string? Note);

/// <summary>100 g/ml başına besin değeri.</summary>
public sealed record Nutrition(decimal? Kcal, decimal? Protein, decimal? Fat, decimal? Carbs)
{
    public bool IsEmpty => Kcal is null && Protein is null && Fat is null && Carbs is null;

    public static Nutrition Create(decimal? kcal, decimal? protein, decimal? fat, decimal? carbs) => new(R(kcal), R(protein), R(fat), R(carbs));

    private static decimal? R(decimal? v) => v is null or < 0 ? null : Math.Round(v.Value, 2, MidpointRounding.AwayFromZero);
}
