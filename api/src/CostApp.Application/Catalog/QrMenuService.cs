using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using CostApp.Application.Costing;
using CostApp.Application.Data;

namespace CostApp.Application.Catalog;

/// <summary>
/// Herkese açık dijital (QR) menü verisi. Giriş gerektirmez; yalnızca menü verisi çıkar (maliyet, tedarikçi, reçete asla).
/// Adres: /qr/&lt;token&gt;/&lt;menuId&gt;?masa=5&amp;lang=en — token Ayarlar'da üretilir.
/// </summary>
public sealed partial class QrMenuService(AppDataService data)
{
    private static readonly Dictionary<string, (string Tr, string En)> Allergen = new()
    {
        ["gluten"] = ("Gluten", "Gluten"), ["crustacean"] = ("Kabuklu deniz ürünleri", "Crustaceans"), ["egg"] = ("Yumurta", "Egg"), ["fish"] = ("Balık", "Fish"),
        ["peanut"] = ("Yer fıstığı", "Peanuts"), ["soy"] = ("Soya", "Soy"), ["milk"] = ("Süt", "Milk"), ["nuts"] = ("Sert kabuklu meyveler", "Tree nuts"),
        ["celery"] = ("Kereviz", "Celery"), ["mustard"] = ("Hardal", "Mustard"), ["sesame"] = ("Susam", "Sesame"), ["sulphite"] = ("Sülfit", "Sulphites"),
        ["lupin"] = ("Acı bakla", "Lupin"), ["mollusc"] = ("Yumuşakçalar", "Molluscs"),
    };

    public sealed record Item(string Name, string Description, decimal Price, string? Image, List<string> Allergens, int? Kcal);
    public sealed record Category(string Name, List<Item> Items);
    public sealed record MenuRef(string Id, string Name);
    public sealed record Page(string Title, string MenuName, string Currency, string Color, string? Logo, string Footer, bool English, List<MenuRef> Menus, string MenuId, List<Category> Categories);

    [GeneratedRegex(@"^/api/images/([0-9a-f-]{36})$", RegexOptions.IgnoreCase)] private static partial Regex ImageRe();
    [GeneratedRegex("^#[0-9a-f]{6}$", RegexOptions.IgnoreCase)] private static partial Regex ColorRe();

    private static string? ImageId(string? url) => url is null ? null : ImageRe().Match(url) is { Success: true } m ? m.Groups[1].Value : null;

    private static JsonObject? Config(JsonObject settings, string token)
    {
        if (settings["qrMenu"] is not JsonObject q) return null;
        var enabled = q["enabled"] is JsonValue e && e.TryGetValue<bool>(out var b) && b;
        return enabled && q["token"]?.ToString() is { Length: > 0 } t && t == token ? q : null;
    }

    private static bool Off(JsonObject q, string key) => q[key] is JsonValue v && v.TryGetValue<bool>(out var b) && !b;

    /// <summary>Görünür menüler: ayarlarda seçilenler (boşsa hepsi).</summary>
    private static List<MenuDto> Visible(CatalogSnapshot s, JsonObject q)
    {
        var ids = (q["menuIds"] as JsonArray)?.Select(x => x?.ToString()).OfType<string>().ToList() ?? [];
        return [.. s.Menus.Where(m => ids.Count == 0 || ids.Contains(m.Id!))];
    }

    public async Task<Page?> MenuAsync(string token, string? menuId, bool en, CancellationToken ct)
    {
        var s = CatalogSnapshot.From(await data.LoadAsync(ct));
        var q = Config(s.Settings, token);
        if (q is null) return null;
        var menus = Visible(s, q);
        var menu = string.IsNullOrEmpty(menuId) ? menus.FirstOrDefault() : menus.FirstOrDefault(m => m.Id == menuId);
        if (menu is null) return null;
        var prod = s.Products.Where(p => p.Id is not null).GroupBy(p => p.Id!).ToDictionary(g => g.Key, g => g.Last());
        var enc = Uri.EscapeDataString(token);
        var noNutrition = Off(q, "showAllergens") && Off(q, "showCalories");
        var categories = (menu.Categories ?? []).Select(c => new Category(c.Name ?? "", [.. (c.Items ?? []).Select(it =>
        {
            if (it.ProductId is null || !prod.TryGetValue(it.ProductId, out var p) || p.Archived == true || it.Hidden == true || it.Price is null) return null;
            var n = noNutrition ? ((List<string>, int?, bool)?)null : FoodCost.Nutrition(s, p.Id!);
            var img = ImageId(p.ImageUrl);
            return new Item(
                (en && !string.IsNullOrEmpty(p.Card?.NameEn) ? p.Card!.NameEn : p.Name) ?? "",
                (en && !string.IsNullOrEmpty(p.Card?.DescriptionEn) ? p.Card!.DescriptionEn : p.Card?.Description) ?? "",
                it.Price.Value,
                img is not null && !Off(q, "showImages") ? $"/qr/{enc}/img/{img}" : null,
                Off(q, "showAllergens") || n is null ? [] : [.. n.Value.Item1.Select(a => Allergen.TryGetValue(a, out var l) ? (en ? l.En : l.Tr) : a)],
                Off(q, "showCalories") || n is null ? null : n.Value.Item2);
        }).OfType<Item>()])).Where(c => c.Items.Count > 0).ToList();
        string? S(JsonNode? n) => n?.ToString() is { Length: > 0 } x ? x : null;
        var logo = ImageId(S(q["logoUrl"]));
        return new Page(
            S(q["title"]) ?? S(s.Settings["businessName"]) ?? "Menü", menu.Name ?? "", S(s.Settings["currency"]) ?? "₺",
            S(q["color"]) is { } col && ColorRe().IsMatch(col) ? col : "#ea580c", logo is null ? null : $"/qr/{enc}/img/{logo}",
            (en ? S(q["footerEn"]) : null) ?? S(q["footer"]) ?? "", !Off(q, "english"),
            [.. menus.Select(m => new MenuRef(m.Id!, m.Name ?? ""))], menu.Id!, categories);
    }

    /// <summary>Yalnızca görünür bir ürünün veya logonun fotoğrafı açılabilir.</summary>
    public async Task<bool> ImageAllowedAsync(string token, string id, CancellationToken ct)
    {
        var s = CatalogSnapshot.From(await data.LoadAsync(ct));
        var q = Config(s.Settings, token);
        if (q is null) return false;
        var allowed = new HashSet<string?> { ImageId(q["logoUrl"]?.ToString()) };
        var visible = Visible(s, q).SelectMany(m => m.Categories ?? []).SelectMany(c => c.Items ?? []).Where(i => i.Hidden != true).Select(i => i.ProductId).ToHashSet();
        foreach (var p in s.Products.Where(p => visible.Contains(p.Id) && p.Archived != true)) allowed.Add(ImageId(p.ImageUrl));
        return allowed.Contains(id);
    }
}
