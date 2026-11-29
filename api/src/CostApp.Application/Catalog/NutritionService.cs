using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Catalog;

namespace CostApp.Application.Catalog;

/// <summary>Hammadde adlarından alerjen ve besin değeri önerisi (yapay zeka). Öneri kaydedilmez; kullanıcı ekranda onaylar.</summary>
public sealed class NutritionService(IAiClient ai)
{
    private const int MaxItems = 60;

    private static JsonObject N(string? d = null)
    {
        var o = new JsonObject { ["type"] = new JsonArray("number", "null") };
        if (d is not null) o["description"] = d;
        return o;
    }

    private static readonly JsonObject Schema = new()
    {
        ["type"] = "object", ["additionalProperties"] = false, ["required"] = new JsonArray("items"),
        ["properties"] = new JsonObject
        {
            ["items"] = new JsonObject
            {
                ["type"] = "array",
                ["items"] = new JsonObject
                {
                    ["type"] = "object", ["additionalProperties"] = false,
                    ["required"] = new JsonArray("id", "allergens", "kcal", "protein", "fat", "carbs", "confidence", "note"),
                    ["properties"] = new JsonObject
                    {
                        ["id"] = new JsonObject { ["type"] = "string" },
                        ["allergens"] = new JsonObject { ["type"] = "array", ["items"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray([.. Ingredient.AllergenIds.Order().Select(a => (JsonNode)a)]) } },
                        ["kcal"] = N("Enerji (kcal), istenen taban miktarı için"), ["protein"] = N("Protein (g)"), ["fat"] = N("Yağ (g)"), ["carbs"] = N("Karbonhidrat (g)"),
                        ["confidence"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("high", "medium", "low") },
                        ["note"] = new JsonObject { ["type"] = "string", ["description"] = "Kısa Türkçe not: varsayım veya belirsizlik; yoksa boş" },
                    },
                },
            },
        },
    };

    private const string Prompt = """
        Bir restoranın hammadde listesindeki kalemler için alerjen ve besin değeri önerisi hazırla.
        Alerjen kodları (Türk Gıda Kodeksi / AB 1169/2011'deki 14 alerjen):
        gluten (buğday, arpa, çavdar, yulaf), crustacean (kabuklu deniz ürünleri), egg (yumurta), fish (balık), peanut (yer fıstığı),
        soy (soya), milk (süt ve laktoz), nuts (sert kabuklu meyveler: badem, fındık, ceviz, kaju, antep fıstığı…), celery (kereviz),
        mustard (hardal), sesame (susam), sulphite (sülfit, ör. şarap, sirke, kuru meyve), lupin (acı bakla), mollusc (yumuşakçalar: midye, kalamar).

        Kurallar:
        - Adlar Türkçe; "1 kg", "750 gr", marka gibi ekler ürünün kendisini değiştirmez.
        - Yalnızca ürünün doğal olarak içerdiği veya yaygın tarifinde bulunan alerjenleri ver. Çapraz bulaşma ("eser miktarda") ekleme.
        - Hazır/karışık ürünlerde (sos, hamur, şarküteri) yaygın içeriğe göre değerlendir, belirsizse confidence=low ve note'ta açıkla.
        - Besin değerleri USDA / TürKomp gibi standart tablolara göre, verilen taban miktarı için (100 g, 100 ml veya 1 adet).
          1 adet için ortalama bir ağırlık varsay ve note'ta yaz (ör. "1 adet ≈ 60 g").
        - Su, tuz gibi enerjisi olmayanlarda 0 ver. Gıda olmayan kalemlerde (ambalaj, kutu, peçete) tüm değerleri null, allergens boş, note "gıda değil".
        - Her kalem için verilen id'yi aynen geri döndür.
        """;

    public async Task<object> SuggestAsync(JsonElement body, CancellationToken ct)
    {
        var items = body.Array("items").ToList();
        if (items.Count == 0) throw new DomainException("Liste boş");
        if (items.Count > MaxItems) throw new DomainException($"Tek seferde en çok {MaxItems} kalem");
        static string Cut(string? s, int max) => s is null ? "" : s.Length > max ? s[..max] : s;
        var list = items.Select(x => new { id = Cut(x.Text("id"), 64), name = Cut(x.Text("name"), 200), group = Cut(x.Text("group"), 100), basis = Cut(x.Text("basis") ?? "100 g", 20) }).ToList();
        var r = await ai.StructuredAsync([new AiText($"{Prompt}\n\nKalemler (JSON):\n{Json.Serialize(list)}")], Schema,
            new AiCallOptions("Alerjen ve besin değeri önerisi", Effort: "low", MaxTokens: 12000), ct);
        var ids = list.Select(x => x.id).ToHashSet();
        var out_ = (r.Value["items"] as JsonArray ?? []).OfType<JsonObject>().Where(x => ids.Contains(x["id"]?.ToString() ?? "")).Select(x =>
        {
            var o = (JsonObject)x.DeepClone();
            o["allergens"] = new JsonArray([.. (x["allergens"] as JsonArray ?? []).Select(a => a?.ToString()).Where(a => a is not null && Ingredient.AllergenIds.Contains(a)).Distinct().Select(a => (JsonNode)a!)]);
            return o;
        }).ToList();
        return new { items = out_, model = r.Model, usage = new { input = r.Usage.Input, output = r.Usage.Output } };
    }
}
