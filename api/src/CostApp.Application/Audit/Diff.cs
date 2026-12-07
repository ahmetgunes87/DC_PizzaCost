using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Common;

namespace CostApp.Application.Audit;

/// <summary>İki kayıt hali arasındaki okunur değişiklik listesi (Node: server/audit.js diffEntity).</summary>
public static class Diff
{
    private static readonly Dictionary<string, string> FieldLabel = new()
    {
        ["name"] = "Ad", ["group"] = "Grup", ["unit"] = "Birim", ["packageSize"] = "Paket miktarı", ["packagePrice"] = "Paket fiyatı",
        ["vatPct"] = "KDV %", ["wastePct"] = "Fire %", ["supplier"] = "Tedarikçi", ["notes"] = "Not", ["minStock"] = "Min. stok",
        ["portions"] = "Porsiyon", ["archived"] = "Pasif", ["hideInMenu"] = "Menüde gizli", ["yieldQty"] = "Çıkan miktar", ["yieldUnit"] = "Birim",
        ["costFactor"] = "Ek katsayı", ["price"] = "Satış fiyatı", ["phone"] = "Telefon", ["ingredientId"] = "Bağlı hammadde", ["date"] = "Tarih",
        ["imageUrl"] = "Görsel", ["allergens"] = "Alerjenler", ["nutrition"] = "Besin değeri", ["card"] = "Reçete kartı", ["stockTracked"] = "Stokta takip", ["deductAt"] = "Hammaddeler düşer",
        ["barcodes"] = "Barkodlar", ["recommendedMultiplier"] = "Tavsiye çarpanı", ["toppingMultiplier"] = "Topping çarpanı", ["categoryMultipliers"] = "Kategori çarpanları", ["categoryTargets"] = "Kategori hedefleri",
        ["targetFoodCostPct"] = "Hedef FC %", ["warningFoodCostPct"] = "Uyarı eşiği %", ["currency"] = "Para birimi", ["defaultVatPct"] = "Alış KDV %",
        ["salesVatPct"] = "Satış KDV %", ["priceIncludesVat"] = "Fiyatlar KDV dahil", ["roundTo"] = "Yuvarlama", ["businessName"] = "İşletme adı",
    };

    private static readonly HashSet<string> Skip = ["id", "lines", "line", "priceHistory", "updatedAt", "categories", "prices", "changes", "createdAt"];

    public static List<Change> Entity(string collection, JsonNode? before, JsonNode? after, IReadOnlyDictionary<string, string>? productNames = null)
    {
        if (before is null) return [];
        if (collection == "sales") return Json.Same(before, after) ? [] : [new Change("Aylık satış adetleri güncellendi")];
        if (collection == "importIssues") return [Change.Of("Kayıt sayısı", (before as JsonArray)?.Count ?? 0, (after as JsonArray)?.Count ?? 0)];

        var out_ = new List<Change>();
        var b = before as JsonObject;
        var a = after as JsonObject;
        var keys = (b?.Select(p => p.Key) ?? []).Concat(a?.Select(p => p.Key) ?? []).Distinct();
        foreach (var k in keys)
        {
            if (Skip.Contains(k)) continue;
            var x = b?[k];
            var y = a?[k];
            if (!Json.Same(x, y)) out_.Add(new Change(FieldLabel.GetValueOrDefault(k, k), Short(x), Short(y)));
        }
        if ((a?.ContainsKey("lines") ?? false) || (b?.ContainsKey("lines") ?? false)) out_.AddRange(Lines(b?["lines"] as JsonArray, a?["lines"] as JsonArray));
        if (collection == "toppings" && !Json.Same(b?["line"], a?["line"]))
            out_.AddRange(Lines(b?["line"] is JsonObject bl ? [bl.DeepClone()] : [], a?["line"] is JsonObject al ? [al.DeepClone()] : []));
        if (collection == "menus") out_.AddRange(Menu(b, a, productNames ?? new Dictionary<string, string>()));
        if (collection == "supplierItems" && !Json.Same(b?["prices"], a?["prices"]))
            out_.Add(new Change("Tedarikçi fiyatları", b?["prices"]?.DeepClone(), a?["prices"]?.DeepClone()));
        if (collection == "scenarios" && (!Json.Same(b?["changes"], a?["changes"]) || !Json.Same(b?["price"], a?["price"])))
            out_.Add(new Change("Senaryo kuralları değişti"));
        return out_;
    }

    private static JsonNode? Short(JsonNode? v)
    {
        if (v is null) return null;
        if (v is JsonValue jv && jv.TryGetValue<string>(out var s))
            return s.Length == 0 ? null : s.Length > 120 ? JsonValue.Create(s[..117] + "…") : JsonValue.Create(s);
        return v.DeepClone();
    }

    private static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    private static decimal? Num(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.Number ? v.GetValue<decimal>() : null;

    private static List<Change> Lines(JsonArray? before, JsonArray? after)
    {
        var res = new List<Change>();
        var b = (before ?? []).OfType<JsonObject>().ToDictionary(l => Str(l["id"]) ?? "", l => l);
        var a = (after ?? []).OfType<JsonObject>().ToDictionary(l => Str(l["id"]) ?? "", l => l);
        string Lbl(JsonObject l) => Str(l["label"]) is { Length: > 0 } x ? x : Str(l["refId"]) is { Length: > 0 } r ? r : "satır";
        string Fmt(decimal? d) => d?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "";
        foreach (var (id, l) in a)
        {
            if (!b.TryGetValue(id, out var o))
            {
                res.Add(Change.Of("Satır eklendi", to: Str(l["type"]) == "fixed" ? $"{Lbl(l)} {Fmt(Num(l["amount"]) ?? 0)} ₺" : $"{Lbl(l)} {Fmt(Num(l["qty"]))}"));
                continue;
            }
            if (Num(o["qty"]) != Num(l["qty"])) res.Add(Change.Of($"{Lbl(l)}: miktar", Num(o["qty"]), Num(l["qty"])));
            if (Num(o["yieldPct"]) != Num(l["yieldPct"])) res.Add(Change.Of($"{Lbl(l)}: verim %", Num(o["yieldPct"]), Num(l["yieldPct"])));
            if (Str(o["refId"]) != Str(l["refId"]) || Str(o["type"]) != Str(l["type"])) res.Add(new Change($"{Lbl(l)}: kalem değişti"));
            if (Num(o["amount"]) != Num(l["amount"])) res.Add(Change.Of($"{Lbl(l)}: tutar", Num(o["amount"]), Num(l["amount"])));
            if (Str(o["label"]) != Str(l["label"])) res.Add(Change.Of("Satır adı", Str(o["label"]), Str(l["label"])));
        }
        foreach (var (id, l) in b) if (!a.ContainsKey(id)) res.Add(Change.Of("Satır silindi", Lbl(l)));
        string Order(IEnumerable<string> ids) => string.Join(",", ids.Where(x => a.ContainsKey(x) && b.ContainsKey(x)));
        if (res.Count == 0 && Order(b.Keys) != Order(a.Keys)) res.Add(new Change("Satır sırası değişti"));
        return res;
    }

    private static List<Change> Menu(JsonObject? before, JsonObject? after, IReadOnlyDictionary<string, string> names)
    {
        var res = new List<Change>();
        static Dictionary<string, (JsonObject Item, string Cat)> Flat(JsonObject? m) =>
            (m?["categories"] as JsonArray ?? []).OfType<JsonObject>()
                .SelectMany(c => (c["items"] as JsonArray ?? []).OfType<JsonObject>().Select(i => (i, cat: Str(c["name"]) ?? "")))
                .GroupBy(x => Str(x.i["productId"]) ?? "").ToDictionary(g => g.Key, g => (g.Last().i, g.Last().cat));
        var b = Flat(before);
        var a = Flat(after);
        string N(string pid) => names.GetValueOrDefault(pid, pid);
        string Fmt(decimal? d) => d?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "";
        foreach (var (pid, x) in a)
        {
            if (!b.TryGetValue(pid, out var o))
            {
                var price = Num(x.Item["price"]);
                res.Add(Change.Of("Ürün eklendi", to: $"{N(pid)} ({x.Cat}){(price is > 0 ? $", {Fmt(price)} ₺" : "")}"));
                continue;
            }
            if (Num(o.Item["price"]) != Num(x.Item["price"])) res.Add(Change.Of($"{N(pid)}: fiyat", Num(o.Item["price"]), Num(x.Item["price"])));
            if (o.Cat != x.Cat) res.Add(Change.Of($"{N(pid)}: kategori", o.Cat, x.Cat));
            bool H(JsonObject i) => i["hidden"] is JsonValue h && h.GetValueKind() == JsonValueKind.True;
            if (H(o.Item) != H(x.Item)) res.Add(Change.Of($"{N(pid)}: menüde", H(o.Item) ? "Gizli" : "Görünür", H(x.Item) ? "Gizli" : "Görünür"));
        }
        foreach (var (pid, o) in b) if (!a.ContainsKey(pid)) res.Add(Change.Of("Ürün çıkarıldı", $"{N(pid)} ({o.Cat})"));
        static string Cats(JsonObject? m) => string.Join(" | ", (m?["categories"] as JsonArray ?? []).OfType<JsonObject>().Select(c => Str(c["name"]) ?? ""));
        if (Cats(before) != Cats(after)) res.Add(Change.Of("Kategoriler", Cats(before), Cats(after)));
        return res;
    }
}
