using System.Text.Json.Nodes;
using CostApp.Application.Catalog;

namespace CostApp.Application.Costing;

/// <summary>
/// Sunucu tarafı maliyet hesabı (alarmlar, asistan, QR menü). İstemcideki src/lib/calc.ts CostEngine'in sade kopyası;
/// Node'daki server/costing.js ile aynı kurallar.
/// </summary>
public sealed class CostEngine
{
    private readonly Dictionary<string, IngredientDto> _ing;
    private readonly Dictionary<string, SubRecipeDto> _sub;
    private readonly Dictionary<string, ProductDto> _prod;
    private readonly Dictionary<string, decimal> _subCache = [];
    private readonly Dictionary<string, decimal> _prodCache = [];
    private readonly HashSet<string> _visiting = [];

    public CostEngine(CatalogSnapshot data)
    {
        _ing = data.Ingredients.Where(x => x.Id is not null).GroupBy(x => x.Id!).ToDictionary(g => g.Key, g => g.Last());
        _sub = data.SubRecipes.Where(x => x.Id is not null).GroupBy(x => x.Id!).ToDictionary(g => g.Key, g => g.Last());
        _prod = data.Products.Where(x => x.Id is not null).GroupBy(x => x.Id!).ToDictionary(g => g.Key, g => g.Last());
    }

    public static decimal GrossPackagePrice(IngredientDto i) =>
        (i.PackagePrice ?? 0) * (1 + (i.VatPct ?? 0) / 100) * (1 + (i.WastePct ?? 0) / 100);

    public decimal IngredientUnitCost(string id) =>
        _ing.TryGetValue(id, out var i) ? GrossPackagePrice(i) / (i.PackageSize is > 0 or < 0 ? i.PackageSize.Value : 1) : 0;

    private decimal LineCost(LineDto l)
    {
        if (l.Type == "fixed") return l.Amount ?? 0;
        var unit = l.RefId is null ? 0 : l.Type switch
        {
            "ingredient" => IngredientUnitCost(l.RefId),
            "sub" => SubUnitCost(l.RefId),
            "product" => ProductCost(l.RefId),
            _ => 0,
        };
        var y = l.YieldPct is null or 0 ? 100 : l.YieldPct.Value;
        return (l.Qty ?? 0) * unit / (y / 100);
    }

    public decimal SubUnitCost(string id)
    {
        if (_subCache.TryGetValue(id, out var c)) return c;
        if (!_sub.TryGetValue(id, out var s) || !_visiting.Add("s:" + id)) return 0;
        var total = (s.Lines ?? []).Sum(LineCost);
        _visiting.Remove("s:" + id);
        var v = s.YieldQty is null or 0 ? 0 : total / s.YieldQty.Value * (s.CostFactor is null or 0 ? 1 : s.CostFactor.Value);
        _subCache[id] = v;
        return v;
    }

    public decimal ProductCost(string id)
    {
        if (_prodCache.TryGetValue(id, out var c)) return c;
        if (!_prod.TryGetValue(id, out var p) || !_visiting.Add("p:" + id)) return 0;
        var total = (p.Lines ?? []).Sum(LineCost);
        _visiting.Remove("p:" + id);
        var v = total / (p.Portions is null or 0 ? 1 : p.Portions.Value);
        _prodCache[id] = v;
        return v;
    }

    public ProductDto? Product(string id) => _prod.GetValueOrDefault(id);
    public IngredientDto? Ingredient(string id) => _ing.GetValueOrDefault(id);
    public SubRecipeDto? SubRecipe(string id) => _sub.GetValueOrDefault(id);
}

/// <summary>Maliyet hesabına giren katalog (AppData'dan okunur).</summary>
public sealed record CatalogSnapshot(JsonObject Settings, List<IngredientDto> Ingredients, List<SubRecipeDto> SubRecipes, List<ProductDto> Products, List<MenuDto> Menus)
{
    public static CatalogSnapshot From(JsonObject data)
    {
        static List<T> L<T>(JsonNode? n) => n is JsonArray a ? [.. a.Select(x => System.Text.Json.JsonSerializer.Deserialize<T>(x!.ToJsonString(), Common.Json.Options)!)] : [];
        return new CatalogSnapshot(data["settings"] as JsonObject ?? new JsonObject(), L<IngredientDto>(data["ingredients"]), L<SubRecipeDto>(data["subRecipes"]),
            L<ProductDto>(data["products"]), L<MenuDto>(data["menus"]));
    }

    public decimal Setting(string key, decimal fallback) =>
        Settings[key] is JsonValue v && v.TryGetValue<decimal>(out var d) ? d : fallback;

    public bool Flag(string key, bool fallback) =>
        Settings[key] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : fallback;
}

public sealed record ProductFoodCost(string ProductId, string Name, decimal Cost, decimal? Price, decimal? FoodCostPct, decimal? Warn);

public static class FoodCost
{
    private static decimal Net(decimal price, CatalogSnapshot s) =>
        s.Flag("priceIncludesVat", false) ? price / (1 + s.Setting("salesVatPct", 0) / 100) : price;

    /// <summary>Menüdeki her aktif ürün için (ilk listelendiği fiyatla) maliyet ve food cost %.</summary>
    public static Dictionary<string, ProductFoodCost> Of(CatalogSnapshot data)
    {
        var e = new CostEngine(data);
        var seen = new Dictionary<string, ProductFoodCost>();
        var catTargets = data.Settings["categoryTargets"] as JsonObject;
        foreach (var m in data.Menus)
            foreach (var c in m.Categories ?? [])
                foreach (var it in c.Items ?? [])
                {
                    if (it.ProductId is null || seen.ContainsKey(it.ProductId)) continue;
                    var p = e.Product(it.ProductId);
                    if (p is null || p.Archived == true) continue;
                    var cost = e.ProductCost(p.Id!);
                    decimal? net = it.Price is > 0 ? Net(it.Price.Value, data) : null;
                    // kategori hedefi varsa uyarı eşiği kategori hedefi + (genel uyarı − genel hedef)
                    decimal? warn = catTargets?[c.Name ?? ""] is JsonValue t && t.TryGetValue<decimal>(out var ct)
                        ? ct + (data.Setting("warningFoodCostPct", 35) - data.Setting("targetFoodCostPct", 30)) : null;
                    seen[p.Id!] = new ProductFoodCost(p.Id!, p.Name ?? "", cost, it.Price, net is { } n && n != 0 ? cost / n * 100 : null, warn);
                }
        return seen;
    }

    /// <summary>Verilen hammaddeleri (doğrudan veya ara reçete/ürün üzerinden) kullanan ürünler.</summary>
    public static HashSet<string> AffectedProducts(CatalogSnapshot data, ISet<string> ingredientIds)
    {
        var subs = new HashSet<string>();
        bool Uses(LineDto l) => (l.Type == "ingredient" && l.RefId is not null && ingredientIds.Contains(l.RefId)) || (l.Type == "sub" && l.RefId is not null && subs.Contains(l.RefId));
        for (var changed = true; changed;)
        {
            changed = false;
            foreach (var s in data.SubRecipes) if (s.Id is not null && !subs.Contains(s.Id) && (s.Lines ?? []).Any(Uses)) { subs.Add(s.Id); changed = true; }
        }
        var prods = new HashSet<string>();
        for (var changed = true; changed;)
        {
            changed = false;
            foreach (var p in data.Products)
                if (p.Id is not null && !prods.Contains(p.Id) && (p.Lines ?? []).Any(l => Uses(l) || (l.Type == "product" && l.RefId is not null && prods.Contains(l.RefId)))) { prods.Add(p.Id); changed = true; }
        }
        return prods;
    }

    private static decimal BasisFactor(string? unit, decimal q) => unit switch
    {
        "g" or "ml" => q / 100,
        "kg" or "lt" => q * 10,
        "cl" => q / 10,
        _ => q,
    };

    /// <summary>Ürünün bir porsiyonundaki alerjenler ve kalorisi (istemcideki lib/nutrition.ts ile aynı kural).</summary>
    public static (List<string> Allergens, int? Kcal, bool AllergensComplete) Nutrition(CatalogSnapshot data, string productId)
    {
        var e = new CostEngine(data);
        var allergens = new List<string>();
        decimal kcal = 0;
        int known = 0, total = 0;
        var unknownAllergen = false;
        void Walk(IEnumerable<LineDto> lines, decimal f, int depth)
        {
            if (depth > 25) return;
            foreach (var l in lines)
            {
                if (l.RefId is null || l.Type == "fixed") continue;
                var q = (l.Qty ?? 0) * f;
                if (l.Type == "ingredient")
                {
                    var i = e.Ingredient(l.RefId);
                    if (i is null) continue;
                    total++;
                    if (i.Allergens is not null) { foreach (var a in i.Allergens) if (!allergens.Contains(a)) allergens.Add(a); }
                    else unknownAllergen = true;
                    if (i.Nutrition?.Kcal is { } k) { kcal += k * BasisFactor(i.Unit, q); known++; }
                }
                else if (l.Type == "sub" && e.SubRecipe(l.RefId) is { YieldQty: > 0 or < 0 } s) Walk(s.Lines ?? [], q / s.YieldQty!.Value, depth + 1);
                else if (l.Type == "product" && e.Product(l.RefId) is { } p) Walk(p.Lines ?? [], q / (p.Portions is null or 0 ? 1 : p.Portions.Value), depth + 1);
            }
        }
        if (e.Product(productId) is { } prod) Walk(prod.Lines ?? [], 1 / (prod.Portions is null or 0 ? 1 : prod.Portions.Value), 0);
        // kalori yalnızca tüm malzemelerin değeri girilmişse gösterilir (eksik toplam yanıltıcı olur)
        return (allergens, total > 0 && known == total ? (int)Math.Round(kcal, MidpointRounding.AwayFromZero) : null, !unknownAllergen);
    }
}
