using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Catalog;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Catalog;
using CostApp.Domain.Documents;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Data;

/// <summary>Yedeğe katılan ek veri bölümü (ör. stok hareketleri, satış girişleri); 2. aşamadaki modüller uygular.</summary>
public interface IDataSection
{
    Task ExportAsync(JsonObject target, CancellationToken ct);
    /// <summary>Geri yüklemede: bölüm verisini siler ve yedektekini yazar (aynı işlem içinde).</summary>
    Task ImportAsync(JsonElement data, CancellationToken ct);
}

/// <summary>Excel'den aktarılmış başlangıç verisi (seed.json).</summary>
public interface ISeedSource
{
    JsonDocument Read();
}

/// <summary>Uygulama verisinin tamamı: /api/data, yedek alma, geri yükleme, sıfırlama.</summary>
public sealed class AppDataService(IAppDbContext db, CollectionRegistry registry, IAppCache cache, IClock clock, IEnumerable<IDataSection> sections)
{
    public const string Tag = "data";

    /// <summary>Tüm katalog + sürüm haritası (önbellekten; herhangi bir kayıt değişince yenilenir).</summary>
    public Task<JsonObject> LoadAsync(CancellationToken ct) =>
        cache.GetOrSetAsync("data:all", async c =>
        {
            var data = await BuildAsync(c);
            data["versions"] = await VersionsAsync(c);
            return data;
        }, TimeSpan.FromMinutes(10), [Tag], ct).ContinueWith(t => (JsonObject)t.Result.DeepClone(), ct, TaskContinuationOptions.OnlyOnRanToCompletion, TaskScheduler.Default);

    public async Task<JsonObject> BackupAsync(CancellationToken ct)
    {
        var data = await BuildAsync(ct);
        foreach (var s in sections) await s.ExportAsync(data, ct);
        return data;
    }

    private async Task<JsonObject> BuildAsync(CancellationToken ct)
    {
        var docs = await db.Documents.AsNoTracking().ToDictionaryAsync(d => d.Id, d => d.Json, ct);
        JsonNode Doc(string key, string fallback) => JsonNode.Parse(docs.GetValueOrDefault(key) ?? fallback)!;
        var ingredients = await db.Ingredients.AsNoTracking().OrderBy(x => x.Name).ToListAsync(ct);
        var subs = await db.SubRecipes.AsNoTracking().OrderBy(x => x.Name).ToListAsync(ct);
        var products = await db.Products.AsNoTracking().OrderBy(x => x.Name).ToListAsync(ct);
        var menus = await db.Menus.AsNoTracking().OrderBy(x => x.SortOrder).ThenBy(x => x.Name).ToListAsync(ct);
        var toppings = await db.Toppings.AsNoTracking().OrderBy(x => x.SortOrder).ToListAsync(ct);
        var suppliers = await db.Suppliers.AsNoTracking().OrderBy(x => x.SortOrder).ToListAsync(ct);
        var supplierItems = await db.SupplierItems.AsNoTracking().OrderBy(x => x.SortOrder).ToListAsync(ct);
        var scenarios = await db.Scenarios.AsNoTracking().OrderBy(x => x.CreatedAt).ThenBy(x => x.Name).ToListAsync(ct);
        return new JsonObject
        {
            ["version"] = 1,
            ["meta"] = Doc(AppDocument.Meta, """{"source":"","importedAt":""}"""),
            ["settings"] = Doc(AppDocument.Settings, "{}"),
            ["ingredients"] = Json.ToNode(ingredients.Select(x => x.ToDto()).ToList()),
            ["subRecipes"] = Json.ToNode(subs.Select(x => x.ToDto()).ToList()),
            ["products"] = Json.ToNode(products.Select(x => x.ToDto()).ToList()),
            ["menus"] = Json.ToNode(menus.Select(x => x.ToDto()).ToList()),
            ["toppings"] = Json.ToNode(toppings.Select(x => x.ToDto()).ToList()),
            ["suppliers"] = Json.ToNode(suppliers.Select(x => x.ToDto()).ToList()),
            ["supplierItems"] = Json.ToNode(supplierItems.Select(x => x.ToDto()).ToList()),
            ["sales"] = Doc(AppDocument.Sales, "{}"),
            ["scenarios"] = Json.ToNode(scenarios.Select(x => x.ToDto()).ToList()),
            ["importIssues"] = Doc(AppDocument.ImportIssues, "[]"),
        };
    }

    /// <summary>İstemcinin sürüm haritası: "products:p1" → 3, "settings" → 2.</summary>
    public async Task<JsonObject> VersionsAsync(CancellationToken ct)
    {
        var map = new JsonObject();
        foreach (var store in registry.All)
            foreach (var (id, v) in await store.VersionsAsync(ct))
                map[store.IsSingle ? store.Name : $"{store.Name}:{id}"] = v;
        return map;
    }

    /// <summary>Katalog verisini siler ve verilen yedekle yeniden yazar (kullanıcılar, şubeler, değişiklik geçmişi korunur).</summary>
    public async Task ReplaceAllAsync(JsonElement data, CancellationToken ct)
    {
        if (data.ValueKind != JsonValueKind.Object) throw new DomainException("Gövde (JSON) eksik");
        foreach (var k in new[] { "ingredients", "products", "menus" })
            if (!data.TryGetProperty(k, out var v) || v.ValueKind != JsonValueKind.Array) throw new DomainException($"Eksik alan: {k}");

        await db.InTransactionAsync(async c =>
        {
            await db.Menus.ExecuteDeleteAsync(c);
            await db.Toppings.ExecuteDeleteAsync(c);
            await db.SupplierItems.ExecuteDeleteAsync(c);
            await db.Suppliers.ExecuteDeleteAsync(c);
            await db.Products.ExecuteDeleteAsync(c);
            await db.SubRecipes.ExecuteDeleteAsync(c);
            await db.Ingredients.ExecuteDeleteAsync(c);
            await db.Scenarios.ExecuteDeleteAsync(c);
            // yalnızca katalog belgeleri; e-posta ayarları gibi sistem belgeleri korunur
            string[] catalogDocs = [AppDocument.Settings, AppDocument.Meta, AppDocument.Sales, AppDocument.ImportIssues];
            await db.Documents.Where(d => catalogDocs.Contains(d.Id)).ExecuteDeleteAsync(c);

            var now = clock.UtcNow;
            List<T> Arr<T>(string key) => data.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Array
                ? [.. v.EnumerateArray().Select(e => Json.Deserialize<T>(e)!).Where(x => x is not null)] : [];

            var ingredients = Arr<IngredientDto>("ingredients");
            foreach (var d in ingredients) { var x = Ingredient.Create(Mapping.Need(d.Id, "id")); x.Apply(d, now); db.Ingredients.Add(x); }
            foreach (var d in Arr<SubRecipeDto>("subRecipes")) { var x = SubRecipe.Create(Mapping.Need(d.Id, "id")); x.Apply(d, now); db.SubRecipes.Add(x); }
            var products = Arr<ProductDto>("products");
            foreach (var d in products) { var x = Product.Create(Mapping.Need(d.Id, "id")); x.Apply(d, now); db.Products.Add(x); }
            // eski yedeklerde "ürünü menüde gizle" ürün üzerindeydi → bulunduğu her menüde gizli satır
            var legacyHidden = products.Where(p => p.HideInMenu == true).Select(p => p.Id!).ToHashSet();
            var productIds = products.Select(p => p.Id!).ToHashSet();
            foreach (var (d, i) in Arr<MenuDto>("menus").Select((d, i) => (d, i)))
            { var x = Menu.Create(Mapping.Need(d.Id, "id")); x.Apply(d, i, productIds, legacyHidden); db.Menus.Add(x); }
            foreach (var (d, i) in Arr<ToppingDto>("toppings").Select((d, i) => (d, i)))
            { var x = Topping.Create(Mapping.Need(d.Id, "id")); x.Apply(d, i); db.Toppings.Add(x); }
            var suppliers = Arr<SupplierDto>("suppliers");
            foreach (var (d, i) in suppliers.Select((d, i) => (d, i)))
            { var x = Supplier.Create(Mapping.Need(d.Id, "id")); x.Apply(d, i); db.Suppliers.Add(x); }
            var supplierIds = suppliers.Select(s => s.Id!).ToHashSet();
            var ingredientIds = ingredients.Select(s => s.Id!).ToHashSet();
            foreach (var (d, i) in Arr<SupplierItemDto>("supplierItems").Select((d, i) => (d, i)))
            {
                var x = SupplierItem.Create(Mapping.Need(d.Id, "id"));
                x.Update(Mapping.Need(d.Name, "name"), d.IngredientId is { } ing && ingredientIds.Contains(ing) ? ing : null, Mapping.ParseDate(d.Date), i,
                    (d.Prices ?? []).Where(p => p.Value is not null).ToDictionary(p => p.Key, p => p.Value!.Value), supplierIds);
                db.SupplierItems.Add(x);
            }
            foreach (var d in Arr<ScenarioDto>("scenarios")) { var x = Scenario.Create(Mapping.Need(d.Id, "id")); x.Apply(d, clock.Today); db.Scenarios.Add(x); }

            string Raw(string key, string fallback) => data.TryGetProperty(key, out var v) && v.ValueKind is JsonValueKind.Object or JsonValueKind.Array ? v.GetRawText() : fallback;
            db.Documents.Add(AppDocument.Create(AppDocument.Settings, Raw("settings", "{}"), now));
            db.Documents.Add(AppDocument.Create(AppDocument.Meta, Raw("meta", """{"source":"","importedAt":""}"""), now));
            await db.SaveChangesAsync(c);

            // satış adetleri ve veri kontrol kayıtları tekil belge kurallarıyla temizlenir
            foreach (var key in new[] { AppDocument.Sales, AppDocument.ImportIssues })
            {
                var store = registry.Get(key);
                using var doc = JsonDocument.Parse(Raw(key, key == AppDocument.Sales ? "{}" : "[]"));
                await store.ApplyAsync(null, key, doc.RootElement, 0, c);
            }
            await db.SaveChangesAsync(c);
            foreach (var s in sections) await s.ImportAsync(data, c);
            return 0;
        }, ct);
        await cache.RemoveByTagAsync(Tag, ct);
    }

    public async Task<bool> IsEmptyAsync(CancellationToken ct) =>
        !await db.Ingredients.AnyAsync(ct) && !await db.Products.AnyAsync(ct) && !await db.Menus.AnyAsync(ct);
}
