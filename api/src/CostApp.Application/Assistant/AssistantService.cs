using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Catalog;
using CostApp.Application.Common;
using CostApp.Application.Costing;
using CostApp.Application.Data;
using CostApp.Application.Inventory;
using CostApp.Application.Planning;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Assistant;
using CostApp.Domain.Inventory;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Assistant;

/// <summary>
/// Yapay zeka asistanı: uygulama verisi üzerinde soru-cevap, senaryo, menü mühendisliği, haftalık içgörü.
/// Model veriye yalnızca salt okunur araçlarla ulaşır (şube bazında). Gizlilik ayarında kapalı veri türünün araçları modele hiç verilmez.
/// </summary>
public sealed class AssistantService(IAppDbContext db, IAiClient ai, AppDataService data, StockService stock, BudgetService budget, ICurrentBranch branch,
    ICurrentUser user, IClock clock) : IWeeklyReporter
{
    private static readonly CultureInfo Tr = CultureInfo.GetCultureInfo("tr-TR");
    private static readonly Dictionary<string, string> DataLabel = new() { ["sales"] = "satış verisi", ["prices"] = "fiyat ve maliyet verisi", ["stock"] = "stok ve kayıp verisi" };

    public sealed record Privacy(bool Sales, bool Prices, bool Stock, bool WeeklyReport);

    public static Privacy PrivacyOf(JsonObject? settings)
    {
        var a = settings?["assistant"] as JsonObject;
        bool B(string k, bool d) => a?[k] is JsonValue v && v.TryGetValue<bool>(out var x) ? x : d;
        return new Privacy(B("sales", true), B("prices", true), B("stock", true), B("weeklyReport", false));
    }

    private static bool Allowed(Privacy p, string need) => need switch { "sales" => p.Sales, "prices" => p.Prices, "stock" => p.Stock, _ => true };

    // ---------------------------------------------------------------- bağlam
    private sealed record Ctx(CatalogSnapshot Data, CostEngine Engine, string BranchName, DateOnly Today);

    private static decimal? R2(decimal? v) => v is null ? null : Math.Round(v.Value, 2, MidpointRounding.AwayFromZero);
    private static decimal? R1(decimal? v) => v is null ? null : Math.Round(v.Value, 1, MidpointRounding.AwayFromZero);
    private static string Lower(string? s) => (s ?? "").ToLower(Tr);
    private static decimal Net(decimal price, CatalogSnapshot s) => s.Flag("priceIncludesVat", false) ? price / (1 + s.Setting("salesVatPct", 0) / 100) : price;

    private static DateOnly D(JsonObject i, string k, string name = "tarih")
    {
        var s = i[k]?.ToString();
        return s is { Length: 10 } && DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d
            : throw new DomainException($"Geçersiz {name}: {s} (YYYY-AA-GG olmalı)");
    }

    private static int I(JsonObject i, string k, int d) => i[k] is JsonValue v && v.TryGetValue<decimal>(out var x) ? (int)x : d;
    private static string? S(JsonObject i, string k) => i[k] is JsonValue v && v.TryGetValue<string>(out var x) && x.Length > 0 ? x : null;

    private static Dictionary<string, (string Category, decimal? Price)> MenuIndex(CatalogSnapshot d)
    {
        var m = new Dictionary<string, (string, decimal?)>();
        foreach (var menu in d.Menus) foreach (var c in menu.Categories ?? []) foreach (var it in c.Items ?? [])
            if (it.ProductId is not null && !m.ContainsKey(it.ProductId)) m[it.ProductId] = (c.Name ?? "", it.Price);
        return m;
    }

    private sealed record SaleRow(string ProductId, string Name, decimal Qty, decimal Revenue, decimal Cost, decimal Discount, decimal Comp);

    private async Task<List<SaleRow>> SalesBy(DateOnly from, DateOnly to, CancellationToken ct)
    {
        var orders = await db.SalesOrders.AsNoTracking().Where(o => o.OrderDate >= from && o.OrderDate <= to).ToListAsync(ct);
        return [.. orders.SelectMany(o => o.Items).GroupBy(i => i.ProductId).Select(g => new SaleRow(g.Key, g.Max(x => x.ProductName) ?? "", g.Sum(x => x.Qty),
            g.Sum(x => x.Qty * (x.UnitPrice ?? 0)), g.Sum(x => x.Qty * (x.UnitCost ?? 0)), g.Sum(x => x.Discount ?? 0), g.Sum(x => x.CompQty ?? 0)))];
    }

    // ---------------------------------------------------------------- araçlar
    private static JsonObject Schema(JsonObject? props = null, params string[] required) => new()
    {
        ["type"] = "object", ["properties"] = props ?? new JsonObject(), ["required"] = new JsonArray([.. required.Select(r => (JsonNode)r)]), ["additionalProperties"] = false,
    };

    private static JsonObject Date(string d) => new() { ["type"] = "string", ["description"] = $"{d} (YYYY-AA-GG)" };

    private sealed record ToolDef(string Name, string[] Needs, string Description, JsonObject Schema, Func<JsonObject, Ctx, CancellationToken, Task<JsonNode?>> Run);

    private IReadOnlyList<ToolDef> Tools => _tools ??= BuildTools();
    private IReadOnlyList<ToolDef>? _tools;

    public static readonly IReadOnlyList<(string Name, string[] Needs)> ToolNames =
    [
        ("context", []), ("menu_items", ["prices"]), ("sales_summary", ["sales"]), ("food_cost_change", ["sales", "prices"]), ("ingredient_price_changes", ["prices"]),
        ("stock_losses", ["stock"]), ("simulate_price_change", ["sales", "prices"]), ("menu_engineering", ["sales", "prices"]), ("low_stock", ["stock"]),
    ];

    private List<ToolDef> BuildTools() =>
    [
        new("context", [], "Bugünün tarihi, çalışılan şube, para birimi, hedef food cost ve uyarı eşiği, kategori hedefleri. Tarih aralığı hesaplamadan önce çağır.",
            Schema(), (_, c, _) => Task.FromResult<JsonNode?>(new JsonObject
            {
                ["today"] = Input.Iso(c.Today), ["branch"] = c.BranchName, ["currency"] = c.Data.Settings["currency"]?.ToString() is { Length: > 0 } cur ? cur : "₺",
                ["targetFoodCostPct"] = c.Data.Settings["targetFoodCostPct"]?.DeepClone(), ["warningFoodCostPct"] = c.Data.Settings["warningFoodCostPct"]?.DeepClone(),
                ["categoryTargets"] = c.Data.Settings["categoryTargets"]?.DeepClone() ?? new JsonObject(), ["pricesIncludeVat"] = c.Data.Flag("priceIncludesVat", false),
                ["salesVatPct"] = c.Data.Settings["salesVatPct"]?.DeepClone(),
            })),

        new("menu_items", ["prices"], "Menüdeki ürünler: kategori, satış fiyatı, güncel porsiyon maliyeti, food cost %. Fiyat/maliyet sorularında kullan. Kaynak ekran: #/urunler/<id>.",
            Schema(new JsonObject { ["category"] = new JsonObject { ["type"] = "string", ["description"] = "İsteğe bağlı kategori adı (ör. Pizzalar)" } }),
            (i, c, _) =>
            {
                var category = S(i, "category");
                var out_ = new List<object>();
                foreach (var menu in c.Data.Menus) foreach (var cat in menu.Categories ?? [])
                {
                    if (category is not null && !Lower(cat.Name).Contains(Lower(category), StringComparison.Ordinal)) continue;
                    foreach (var it in cat.Items ?? [])
                    {
                        var p = it.ProductId is null ? null : c.Engine.Product(it.ProductId);
                        if (p is null || p.Archived == true) continue;
                        var cost = c.Engine.ProductCost(p.Id!);
                        decimal? net = it.Price is > 0 ? Net(it.Price.Value, c.Data) : null;
                        out_.Add(new { productId = p.Id, name = p.Name, menu = menu.Name, category = cat.Name, price = it.Price, cost = R2(cost),
                            foodCostPct = net is { } n ? R1(cost / n * 100) : null, hiddenInMenu = it.Hidden == true, link = $"#/urunler/{p.Id}" });
                    }
                }
                return Task.FromResult(Json.ToNode(new { count = out_.Count, items = out_.Take(120) }));
            }),

        new("sales_summary", ["sales"], "Dönem satışları: toplam ciro, satış anındaki maliyet, food cost %, indirim ve ikram; ürün veya kategori kırılımı (en çok satandan). Kaynak ekran: #/satis-girisi, #/.",
            Schema(new JsonObject
            {
                ["from"] = Date("Başlangıç"), ["to"] = Date("Bitiş"), ["group_by"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("product", "category") },
                ["limit"] = new JsonObject { ["type"] = "integer", ["description"] = "En çok kaç satır (varsayılan 25)" },
            }, "from", "to"),
            async (i, c, ct) =>
            {
                var (from, to) = (D(i, "from", "başlangıç"), D(i, "to", "bitiş"));
                var byCategory = S(i, "group_by") == "category";
                var rows = await SalesBy(from, to, ct);
                var idx = MenuIndex(c.Data);
                decimal tr = rows.Sum(x => x.Revenue), tc = rows.Sum(x => x.Cost);
                var list = rows.GroupBy(x => byCategory ? idx.TryGetValue(x.ProductId, out var m) ? m.Category : "Menüde değil" : x.ProductId)
                    .Select(g => new { key = g.Key, name = byCategory ? g.Key : g.First().Name, qty = g.Sum(x => x.Qty), revenue = g.Sum(x => x.Revenue), cost = g.Sum(x => x.Cost),
                        link = byCategory ? null : $"#/urunler/{g.Key}" })
                    .OrderByDescending(g => g.revenue).Take(Math.Min(I(i, "limit", 25), 80))
                    .Select(g => new { g.key, g.name, g.qty, revenue = R2(g.revenue), cost = R2(g.cost), g.link, foodCostPct = g.revenue != 0 ? R1(g.cost / g.revenue * 100) : null,
                        revenueSharePct = tr != 0 ? R1(g.revenue / tr * 100) : null });
                return Json.ToNode(new
                {
                    from = Input.Iso(from), to = Input.Iso(to),
                    total = new { revenue = R2(tr), cost = R2(tc), qty = rows.Sum(x => x.Qty), discount = rows.Sum(x => x.Discount), comp = rows.Sum(x => x.Comp), foodCostPct = tr != 0 ? R1(tc / tr * 100) : null },
                    rows = list, note = "Maliyet, satış girildiği andaki reçete maliyetidir.",
                });
            }),

        new("food_cost_change", ["sales", "prices"], "İki dönem arasında food cost neden değişti: toplam etki, ürün bazında birim maliyet / fiyat değişimi ve satış karması (mix) etkisi, aradaki hammadde zamları. \"Food cost neden arttı\" sorularında kullan.",
            Schema(new JsonObject { ["from1"] = Date("Önceki dönem başı"), ["to1"] = Date("Önceki dönem sonu"), ["from2"] = Date("Sonraki dönem başı"), ["to2"] = Date("Sonraki dönem sonu") }, "from1", "to1", "from2", "to2"),
            async (i, c, ct) =>
            {
                var a = await SalesBy(D(i, "from1"), D(i, "to1"), ct);
                var b = await SalesBy(D(i, "from2"), D(i, "to2"), ct);
                decimal ra = a.Sum(x => x.Revenue), ca = a.Sum(x => x.Cost), rb = b.Sum(x => x.Revenue), cb = b.Sum(x => x.Cost);
                decimal? fa = ra != 0 ? ca / ra : null, fb = rb != 0 ? cb / rb : null;
                var am = a.ToDictionary(x => x.ProductId);
                var prods = b.Select(x =>
                {
                    am.TryGetValue(x.ProductId, out var p);
                    decimal? uc1 = p is { Qty: not 0 } ? p.Cost / p.Qty : null, uc2 = x.Qty != 0 ? x.Cost / x.Qty : null;
                    decimal? up1 = p is { Qty: not 0 } ? p.Revenue / p.Qty : null, up2 = x.Qty != 0 ? x.Revenue / x.Qty : null;
                    decimal share1 = p is not null && ra != 0 ? p.Revenue / ra : 0, share2 = rb != 0 ? x.Revenue / rb : 0;
                    decimal? fc1 = p is { Revenue: not 0 } ? p.Cost / p.Revenue : null, fc2 = x.Revenue != 0 ? x.Cost / x.Revenue : null;
                    // food cost puanına katkı: (fc2 - fc1) × pay2 (maliyet/fiyat etkisi) + (pay2 - pay1) × (fc1 - genel fc1) (karma etkisi)
                    decimal? costEffect = fc1 is not null && fc2 is not null ? (fc2 - fc1) * share2 * 100 : null;
                    decimal? mixEffect = fc1 is not null && fa is not null ? (share2 - share1) * (fc1 - fa) * 100 : null;
                    return new { name = x.Name, link = $"#/urunler/{x.ProductId}", qty1 = p?.Qty ?? 0, qty2 = x.Qty, unitCost1 = R2(uc1), unitCost2 = R2(uc2), unitPrice1 = R2(up1), unitPrice2 = R2(up2),
                        foodCost1 = R1(fc1 * 100), foodCost2 = R1(fc2 * 100), revenueShare1 = R1(share1 * 100), revenueShare2 = R1(share2 * 100),
                        costPriceEffectPts = R2(costEffect), mixEffectPts = R2(mixEffect) };
                }).OrderByDescending(x => Math.Abs((x.costPriceEffectPts ?? 0) + (x.mixEffectPts ?? 0))).Take(15).ToList();
                var changes = await Tools.First(t => t.Name == "ingredient_price_changes").Run(new JsonObject { ["from"] = i["from1"]?.DeepClone(), ["to"] = i["to2"]?.DeepClone(), ["limit"] = 10 }, c, ct);
                return Json.ToNode(new
                {
                    period1 = new { from = i["from1"]?.ToString(), to = i["to1"]?.ToString(), revenue = R2(ra), foodCostPct = R1(fa * 100) },
                    period2 = new { from = i["from2"]?.ToString(), to = i["to2"]?.ToString(), revenue = R2(rb), foodCostPct = R1(fb * 100) },
                    changePts = fa is not null && fb is not null ? R2((fb - fa) * 100) : null, topProducts = prods, ingredientPriceChanges = changes?["items"]?.DeepClone(),
                    note = "costPriceEffectPts: ürünün kendi food cost değişiminin genel food cost'a etkisi (puan); mixEffectPts: satış payı değişiminin etkisi.",
                });
            }),

        new("ingredient_price_changes", ["prices"], "Dönemde fiyatı değişen hammaddeler (paket fiyatı, KDV hariç), değişim yüzdesi ve etkilediği ürün sayısı. Kaynak ekran: #/hammaddeler?id=<id>.",
            Schema(new JsonObject { ["from"] = Date("Başlangıç"), ["to"] = Date("Bitiş"), ["limit"] = new JsonObject { ["type"] = "integer" } }, "from", "to"),
            (i, c, _) =>
            {
                var (from, to) = (Input.Iso(D(i, "from")), Input.Iso(D(i, "to")));
                var out_ = new List<(string Name, string? Group, decimal? From, decimal? To, decimal Pct, string Last, int Affected, string Link)>();
                foreach (var ing in c.Data.Ingredients.Where(x => x.Id is not null))
                {
                    var h = (ing.PriceHistory ?? []).Where(p => p.Date is not null).OrderBy(p => p.Date, StringComparer.Ordinal).ToList();
                    var before = h.LastOrDefault(p => string.CompareOrdinal(p.Date, from) <= 0) ?? h.FirstOrDefault(p => string.CompareOrdinal(p.Date, from) > 0 && string.CompareOrdinal(p.Date, to) <= 0);
                    var after = h.LastOrDefault(p => string.CompareOrdinal(p.Date, to) <= 0);
                    if (before is null || after is null || ReferenceEquals(before, after) || before.Price is null or 0 || before.Price == after.Price) continue;
                    var pct = ((after.Price ?? 0) - before.Price.Value) / before.Price.Value * 100;
                    out_.Add((ing.Name ?? "", ing.Group, R2(before.Price), R2(after.Price), R1(pct)!.Value, after.Date!, FoodCost.AffectedProducts(c.Data, new HashSet<string> { ing.Id! }).Count, $"#/hammaddeler?id={ing.Id}"));
                }
                var items = out_.OrderByDescending(x => Math.Abs(x.Pct) * (x.Affected + 1)).Take(Math.Min(I(i, "limit", 20), 50))
                    .Select(x => new { name = x.Name, group = x.Group, from = x.From, to = x.To, changePct = x.Pct, lastChange = x.Last, affectedProducts = x.Affected, link = x.Link });
                return Task.FromResult(Json.ToNode(new { from, to, count = out_.Count, items }));
            }),

        new("stock_losses", ["stock"], "Dönemde fire ve sayımda çıkan açıklanamayan kayıp: hammadde bazında ve ürün bazlı fire olarak ürün bazında, güncel birim maliyetle ₺. \"En çok kayıp hangi üründe/hammaddede\" sorularında kullan. Kaynak: #/varyans, #/stok.",
            Schema(new JsonObject { ["from"] = Date("Başlangıç"), ["to"] = Date("Bitiş") }, "from", "to"),
            async (i, c, ct) =>
            {
                var (from, to) = (D(i, "from"), D(i, "to"));
                var moves = await db.StockMovements.AsNoTracking().Where(m => m.MoveDate >= from && m.MoveDate <= to && (m.MoveType == MoveTypes.Waste || m.MoveType == MoveTypes.Count))
                    .Select(m => new { m.IngredientId, m.ProductId, m.MoveType, m.Qty }).ToListAsync(ct);
                var ing = new Dictionary<string, (string Name, decimal Waste, decimal Unexplained, string Link)>();
                var prod = new Dictionary<string, (string Name, decimal Value, string Link)>();
                foreach (var x in moves)
                {
                    var g = c.Engine.Ingredient(x.IngredientId);
                    if (g is null) continue;
                    var value = -x.Qty * c.Engine.IngredientUnitCost(g.Id!);
                    var e = ing.GetValueOrDefault(g.Id!, (g.Name ?? "", 0, 0, $"#/hammaddeler?id={g.Id}"));
                    ing[g.Id!] = x.MoveType == MoveTypes.Waste ? e with { Waste = e.Waste + value } : e with { Unexplained = e.Unexplained + value };
                    if (x.MoveType == MoveTypes.Waste && x.ProductId is not null)
                    {
                        var pe = prod.GetValueOrDefault(x.ProductId, (c.Engine.Product(x.ProductId)?.Name ?? "?", 0, $"#/urunler/{x.ProductId}"));
                        prod[x.ProductId] = pe with { Value = pe.Value + value };
                    }
                }
                var list = ing.Values.Select(e => new { name = e.Name, waste = R2(e.Waste), unexplained = R2(e.Unexplained), link = e.Link, total = R2(e.Waste + e.Unexplained) }).OrderByDescending(x => x.total).ToList();
                return Json.ToNode(new
                {
                    from = Input.Iso(from), to = Input.Iso(to), totalWaste = R2(list.Sum(x => x.waste)), totalUnexplained = R2(list.Sum(x => x.unexplained)),
                    topIngredients = list.Take(20), productWaste = prod.Values.Select(x => new { name = x.Name, wasteValue = R2(x.Value), link = x.Link }).OrderByDescending(x => x.wasteValue).Take(10),
                    note = "Açıklanamayan kayıp yalnızca sayım yapılan kalemlerde ölçülür (eksi = sayımda fazla çıktı).",
                });
            }),

        new("simulate_price_change", ["sales", "prices"], "Fiyat değişikliği senaryosu: kategori veya ürünlere % zam/indirim yapılırsa aylık (30 gün) ciro, kâr ve food cost ne olur. Satış adetleri son N günden alınır ve sabit varsayılır. Kaynak: #/simulasyon.",
            Schema(new JsonObject
            {
                ["pct"] = new JsonObject { ["type"] = "number", ["description"] = "Değişim yüzdesi (zam +8, indirim -5)" }, ["category"] = new JsonObject { ["type"] = "string" },
                ["product_names"] = new JsonObject { ["type"] = "array", ["items"] = new JsonObject { ["type"] = "string" } },
                ["days"] = new JsonObject { ["type"] = "integer", ["description"] = "Satış geçmişi gün sayısı (varsayılan 30)" },
            }, "pct"),
            async (i, c, ct) =>
            {
                var pct = i["pct"] is JsonValue pv && pv.TryGetValue<decimal>(out var pp) ? pp : 0;
                var category = S(i, "category");
                var names = (i["product_names"] as JsonArray ?? []).Select(x => Lower(x?.ToString())).Where(x => x.Length > 0).ToList();
                var d = Math.Clamp(I(i, "days", 30), 7, 180);
                var to = c.Today;
                var sales = (await SalesBy(to.AddDays(-(d - 1)), to, ct)).ToDictionary(x => x.ProductId);
                var scale = 30m / d;
                decimal br_ = 0, bc = 0, nr = 0;
                var affected = new List<object>();
                foreach (var (pid, l) in MenuIndex(c.Data))
                {
                    var p = c.Engine.Product(pid);
                    if (p is null || p.Archived == true || l.Price is null or 0) continue;
                    var qty = (sales.GetValueOrDefault(pid)?.Qty ?? 0) * scale;
                    var cost = c.Engine.ProductCost(pid) * qty;
                    var net = Net(l.Price.Value, c.Data) * qty;
                    var hit = (category is not null && Lower(l.Category).Contains(Lower(category), StringComparison.Ordinal)) || names.Any(n => Lower(p.Name).Contains(n, StringComparison.Ordinal));
                    br_ += net; bc += cost;
                    nr += hit ? net * (1 + pct / 100) : net;
                    if (hit) affected.Add(new { name = p.Name, price = l.Price, newPrice = R2(l.Price * (1 + pct / 100)), monthlyQty = Math.Round(qty, MidpointRounding.AwayFromZero), link = $"#/urunler/{pid}" });
                }
                if (affected.Count == 0) return new JsonObject { ["error"] = "Eşleşen ürün yok. Kategori adını veya ürün adlarını menu_items ile kontrol et." };
                object F(decimal r, decimal co) => new { netRevenue = R2(r), cost = R2(co), grossProfit = R2(r - co), foodCostPct = r != 0 ? R1(co / r * 100) : null };
                return Json.ToNode(new
                {
                    basedOnDays = d, assumption = "Satış adetleri değişmez varsayıldı (fiyat esnekliği yok). Ciro KDV hariç.", current = F(br_, bc), scenario = F(nr, bc),
                    monthlyProfitChange = R2((nr - bc) - (br_ - bc)), affected = affected.Take(40), affectedCount = affected.Count,
                });
            }),

        new("menu_engineering", ["sales", "prices"], "Menü mühendisliği (Kasavana-Smith): ürünleri satış adedi ve birim katkı payına göre Yıldız / Beygir / Bilmece / Zayıf olarak sınıflar. Hangi ürün çıkarılmalı, hangisine zam, hangisi öne çıkarılmalı sorularında kullan. Kaynak: #/menu-muhendisligi.",
            Schema(new JsonObject { ["from"] = Date("Başlangıç"), ["to"] = Date("Bitiş") }, "from", "to"),
            async (i, c, ct) =>
            {
                var (from, to) = (D(i, "from"), D(i, "to"));
                var idx = MenuIndex(c.Data);
                var rows = (await SalesBy(from, to, ct)).Where(x => x.Qty > 0 && c.Engine.Product(x.ProductId) is not null && idx.TryGetValue(x.ProductId, out var m) && m.Price is > 0)
                    .Select(x =>
                    {
                        var price = Net(idx[x.ProductId].Price!.Value, c.Data);
                        var cost = c.Engine.ProductCost(x.ProductId);
                        return (x.Name, Category: idx[x.ProductId].Category, x.Qty, Contribution: price - cost, Fc: price != 0 ? cost / price * 100 : (decimal?)null, Link: $"#/urunler/{x.ProductId}");
                    }).ToList();
                if (rows.Count == 0) return new JsonObject { ["error"] = "Bu dönemde satış yok" };
                var totalQty = rows.Sum(x => x.Qty);
                var avgCm = rows.Sum(x => x.Contribution * x.Qty) / totalQty;
                var popT = 1m / rows.Count * 0.7m;
                string Cls((string, string, decimal Qty, decimal Contribution, decimal?, string) x)
                {
                    bool hp = x.Qty / totalQty >= popT, hc = x.Contribution >= avgCm;
                    return hp && hc ? "Yıldız" : hp ? "Beygir" : hc ? "Bilmece" : "Zayıf";
                }
                var items = rows.Select(x => new { name = x.Name, category = x.Category, qty = x.Qty, contribution = R2(x.Contribution), foodCostPct = R1(x.Fc), link = x.Link, @class = Cls(x), salesSharePct = R1(x.Qty / totalQty * 100) })
                    .OrderByDescending(x => x.qty).Take(60);
                return Json.ToNode(new
                {
                    from = Input.Iso(from), to = Input.Iso(to), products = rows.Count, avgContribution = R2(avgCm), popularityThresholdPct = R1(popT * 100), items,
                    advice = new Dictionary<string, string> { ["Yıldız"] = "koru, öne çıkar", ["Beygir"] = "porsiyon/maliyet optimize et, küçük zam dene", ["Bilmece"] = "görünürlüğü artır, personel önersin", ["Zayıf"] = "yeniden tasarla veya çıkar" },
                });
            }),

        new("low_stock", ["stock"], "Minimum stoğun altındaki ve eksiye düşmüş hammaddeler (bu şube). Kaynak: #/stok, #/siparis.", Schema(),
            async (_, c, ct) =>
            {
                var q = await stock.CurrentQty(ct);
                var mins = await stock.MinStocksAsync(ct: ct);
                var items = c.Data.Ingredients.Where(x => x.Id is not null)
                    .Where(x => (mins.TryGetValue(x.Id!, out var m) && m > 0 && q.GetValueOrDefault(x.Id!) < m) || q.GetValueOrDefault(x.Id!) < 0)
                    .Select(x => new { name = x.Name, unit = x.Unit, qty = R2(q.GetValueOrDefault(x.Id!)), minStock = mins.TryGetValue(x.Id!, out var m) ? m : (decimal?)null, link = $"#/hammaddeler?id={x.Id}" }).ToList();
                return Json.ToNode(new { count = items.Count, items = items.Take(40) });
            }),
    ];

    private async Task<Ctx> ContextAsync(CancellationToken ct)
    {
        var all = CatalogSnapshot.From(await data.LoadAsync(ct));
        var name = await db.Branches.AsNoTracking().Where(b => b.Id == branch.Id).Select(b => b.Name).FirstOrDefaultAsync(ct);
        return new Ctx(all, new CostEngine(all), name ?? "Merkez", budget.LocalToday);
    }

    private static string System(Ctx c, List<string> disabled) => $"""
        Sen bir restoran maliyet yönetimi uygulamasının asistanısın. Şube: {c.BranchName}. Bugün {Input.Iso(c.Today)}.
        Kurallar:
        - Yalnızca araçlardan gelen gerçek rakamlarla yanıt ver; rakam uydurma. Veri yoksa veya yetersizse açıkça söyle ve neyin girilmesi gerektiğini belirt.
        - Türkçe, kısa ve net yaz. Önce doğrudan cevap (1–2 cümle), sonra gerekirse madde işaretli ayrıntı. Tutarları "1.234 ₺", yüzdeleri "%12,5" biçiminde yaz.
        - Kaynak ekranlara araç sonuçlarındaki link alanlarıyla markdown bağlantı ver: [Margarita](#/urunler/p1), [Varyans Raporu](#/varyans). Başka adres uydurma.
        - "Geçen ay", "bu hafta" gibi ifadeler için önce context aracıyla bugünün tarihini al ve takvim aralığını kendin hesapla (ay = ayın 1'i ile son günü).
        - Senaryolarda varsayımları (adetlerin değişmediği, KDV) belirt. Öneri verirken gerekçeyi rakamla göster.
        - Kullanıcının verisini değiştiremezsin; değişiklik için ilgili ekranı öner.{(disabled.Count > 0 ? $"\n- Gizlilik ayarı nedeniyle şu veri türleri sana kapalı: {string.Join(", ", disabled)}. Bu verileri gerektiren sorularda bunu söyle." : "")}
        """;

    // ---------------------------------------------------------------- kullanım senaryoları
    public async Task<object> ConfigAsync(CancellationToken ct)
    {
        var settings = (await data.LoadAsync(ct))["settings"] as JsonObject;
        return new { enabled = ai.Enabled, privacy = PrivacyOf(settings), tools = ToolNames.Select(t => new { name = t.Name, needs = t.Needs }) };
    }

    /// <summary>Soru-cevap. Geçmiş yalnızca metin, son 12 mesaj.</summary>
    public async Task<AiChatResult> AskAsync(JsonElement body, CancellationToken ct, int maxTurns = 8)
    {
        var hist = body.Array("messages").Select(m => (Role: m.Text("role"), Content: m.Text("content")))
            .Where(m => m.Role is "user" or "assistant" && !string.IsNullOrWhiteSpace(m.Content))
            .TakeLast(12).Select(m => new AiMessage(m.Role!, m.Content!.Length > 4000 ? m.Content[..4000] : m.Content)).ToList();
        if (hist.Count == 0 || hist[^1].Role != "user") throw new DomainException("Soru boş");
        while (hist.Count > 0 && hist[0].Role != "user") hist.RemoveAt(0);
        if (!ai.Enabled) throw new AiException(503, "Asistan için yapay zeka anahtarı tanımlı değil (.env içinde ANTHROPIC_API_KEY).");
        var c = await ContextAsync(ct);
        var privacy = PrivacyOf(c.Data.Settings);
        var tools = Tools.Where(t => t.Needs.All(n => Allowed(privacy, n))).Select(t => new AiTool(t.Name, t.Description, t.Schema, (i, x) => t.Run(i, c, x))).ToList();
        var disabled = new[] { "sales", "prices", "stock" }.Where(k => !Allowed(privacy, k)).Select(k => DataLabel[k]).ToList();
        return await ai.ChatAsync(System(c, disabled), hist, tools, maxTurns, ct);
    }

    /// <summary>Test ve tanı için: aracı modelsiz çalıştırır (gizlilik ayarına uyar).</summary>
    public async Task<JsonNode?> RunToolAsync(string name, JsonObject input, CancellationToken ct)
    {
        var c = await ContextAsync(ct);
        var privacy = PrivacyOf(c.Data.Settings);
        var t = Tools.FirstOrDefault(x => x.Name == name && x.Needs.All(n => Allowed(privacy, n))) ?? throw new DomainException($"Araç kapalı veya yok: {name}");
        return await t.Run(input, c, ct);
    }

    // ---------------------------------------------------------------- haftalık içgörü
    private const string WeeklyPrompt = """
        Geçen haftanın (pazartesi–pazar) haftalık içgörü raporunu hazırla. Bir önceki haftayla karşılaştır.
        Başlıklar: **Özet** (ciro, food cost, değişim), **Dikkat** (anomaliler: food cost artışı ve nedeni, zamlanan hammaddeler, fire/kayıp, düşük stok),
        **Fırsatlar** (menü mühendisliğine göre zam/öne çıkarma/çıkarma önerileri, rakamlarla), **Bu hafta yapılacaklar** (en fazla 5 madde).
        Veri yoksa ilgili başlıkta kısaca belirt.
        """;

    public async Task<object> WeeklyInsightsAsync(CancellationToken ct)
    {
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new { messages = new[] { new { role = "user", content = WeeklyPrompt } } }));
        var r = await AskAsync(doc.RootElement, ct, maxTurns: 12);
        var row = AssistantReport.Create(branch.Id, r.Answer, user.DisplayName ?? "Otomatik", clock.UtcNow);
        db.AssistantReports.Add(row);
        await db.SaveChangesAsync(ct);
        return new { id = row.Id, at = Input.Iso(row.At), text = r.Answer, usage = new { input = r.Usage.Input, output = r.Usage.Output } };
    }

    public async Task<List<object>> ReportsAsync(int? limit, CancellationToken ct) =>
        [.. (await db.AssistantReports.AsNoTracking().OrderByDescending(r => r.At).ThenByDescending(r => r.Id).Take(Math.Clamp(limit is > 0 ? limit.Value : 12, 1, 52)).ToListAsync(ct))
            .Select(x => (object)new { id = x.Id, at = Input.Iso(x.At), text = x.Text, createdBy = x.CreatedBy ?? "" })];

    // IWeeklyReporter
    public bool Enabled(JsonObject settings) => ai.Enabled && PrivacyOf(settings).WeeklyReport;

    /// <summary>Bu ISO haftasında (pazartesi başlangıç) rapor var mı.</summary>
    public async Task<bool> HasReportThisWeekAsync(CancellationToken ct)
    {
        var t = budget.LocalToday;
        var monday = t.AddDays(-(((int)t.DayOfWeek + 6) % 7)).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        return await db.AssistantReports.AnyAsync(r => r.At >= monday, ct);
    }

    public async Task<string> CreateAsync(CancellationToken ct)
    {
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new { messages = new[] { new { role = "user", content = WeeklyPrompt } } }));
        var r = await AskAsync(doc.RootElement, ct, maxTurns: 12);
        db.AssistantReports.Add(AssistantReport.Create(branch.Id, r.Answer, "Otomatik", clock.UtcNow));
        await db.SaveChangesAsync(ct);
        return r.Answer.Split('\n').FirstOrDefault(l => l.Trim().Length > 0 && !l.StartsWith('#'))?.Replace("*", "").Replace("#", "").Trim() ?? "";
    }
}
