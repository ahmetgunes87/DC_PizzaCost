using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Catalog;
using CostApp.Domain.Documents;
using CostApp.Domain.Identity;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Catalog;

/// <summary>Sürüm kontrollü kaydedilen bir kayıt türü (koleksiyon veya tekil belge).</summary>
public interface ICollectionStore
{
    string Name { get; }
    string Perm { get; }
    bool IsSingle => false;
    Task<IAggregateRoot?> FindAsync(string id, CancellationToken ct);
    JsonNode? ToJson(IAggregateRoot root);
    /// <summary>Gövdeyi kayda uygular; kayıt yoksa oluşturup bağlama ekler.</summary>
    Task<IAggregateRoot> ApplyAsync(IAggregateRoot? existing, string id, JsonElement body, int sort, CancellationToken ct);
    /// <summary>Kaydı siler; bağlı kayıtlardaki etkileri (ör. ürünü menülerden çıkarma) uygular.</summary>
    Task RemoveAsync(IAggregateRoot root, CancellationToken ct);
    Task<List<(string Id, int Version)>> VersionsAsync(CancellationToken ct);
}

public sealed class CollectionRegistry(IEnumerable<ICollectionStore> stores)
{
    private readonly Dictionary<string, ICollectionStore> _stores = stores.ToDictionary(s => s.Name);

    public ICollectionStore Get(string name) =>
        _stores.TryGetValue(name, out var s) ? s : throw new NotFoundException($"Bilinmeyen koleksiyon: {name}");

    public bool TryGet(string name, out ICollectionStore store) => _stores.TryGetValue(name, out store!);

    public IEnumerable<ICollectionStore> All => _stores.Values;
}

public abstract class CollectionStore<TAgg, TDto>(IAppDbContext db, IClock clock) : ICollectionStore
    where TAgg : AggregateRoot<string>
    where TDto : class
{
    protected IAppDbContext Db { get; } = db;
    protected IClock Clock { get; } = clock;
    public abstract string Name { get; }
    public abstract string Perm { get; }
    protected abstract DbSet<TAgg> Set { get; }
    protected abstract TAgg Create(string id);
    protected abstract TDto ToDto(TAgg x);
    protected abstract Task Apply(TAgg x, TDto d, int sort, CancellationToken ct);

    public async Task<IAggregateRoot?> FindAsync(string id, CancellationToken ct) => await Set.FindAsync([id], ct);

    public JsonNode? ToJson(IAggregateRoot root) => Json.ToNode(ToDto((TAgg)root));

    public async Task<IAggregateRoot> ApplyAsync(IAggregateRoot? existing, string id, JsonElement body, int sort, CancellationToken ct)
    {
        if (body.ValueKind != JsonValueKind.Object) throw new DomainException("Gövde (JSON) eksik");
        var dto = Json.Deserialize<TDto>(body) ?? throw new DomainException("Gövde (JSON) eksik");
        var x = (TAgg?)existing;
        if (x is null)
        {
            x = Create(id);
            Set.Add(x);
        }
        await Apply(x, dto, sort, ct);
        return x;
    }

    public virtual Task RemoveAsync(IAggregateRoot root, CancellationToken ct)
    {
        Set.Remove((TAgg)root);
        return Task.CompletedTask;
    }

    public async Task<List<(string Id, int Version)>> VersionsAsync(CancellationToken ct) =>
        (await Set.AsNoTracking().Select(x => new { x.Id, x.Version }).ToListAsync(ct)).Select(x => (x.Id, x.Version)).ToList();
}

public sealed class IngredientStore(IAppDbContext db, IClock clock) : CollectionStore<Ingredient, IngredientDto>(db, clock)
{
    public override string Name => "ingredients";
    public override string Perm => Permissions.Ingredients;
    protected override DbSet<Ingredient> Set => Db.Ingredients;
    protected override Ingredient Create(string id) => Ingredient.Create(id);
    protected override IngredientDto ToDto(Ingredient x) => x.ToDto();
    protected override Task Apply(Ingredient x, IngredientDto d, int sort, CancellationToken ct) { x.Apply(d, Clock.UtcNow); return Task.CompletedTask; }

    /// <summary>Hammadde silinince tedarikçi fiyat satırlarındaki bağı kalkar.</summary>
    public override async Task RemoveAsync(IAggregateRoot root, CancellationToken ct)
    {
        foreach (var s in await Db.SupplierItems.Where(s => s.IngredientId == root.Key).ToListAsync(ct)) s.UnlinkIngredient();
        await base.RemoveAsync(root, ct);
    }
}

public sealed class SubRecipeStore(IAppDbContext db, IClock clock) : CollectionStore<SubRecipe, SubRecipeDto>(db, clock)
{
    public override string Name => "subRecipes";
    public override string Perm => Permissions.Recipes;
    protected override DbSet<SubRecipe> Set => Db.SubRecipes;
    protected override SubRecipe Create(string id) => SubRecipe.Create(id);
    protected override SubRecipeDto ToDto(SubRecipe x) => x.ToDto();
    protected override Task Apply(SubRecipe x, SubRecipeDto d, int sort, CancellationToken ct) { x.Apply(d, Clock.UtcNow); return Task.CompletedTask; }
}

public sealed class ProductStore(IAppDbContext db, IClock clock) : CollectionStore<Product, ProductDto>(db, clock)
{
    public override string Name => "products";
    public override string Perm => Permissions.Recipes;
    protected override DbSet<Product> Set => Db.Products;
    protected override Product Create(string id) => Product.Create(id);
    protected override ProductDto ToDto(Product x) => x.ToDto();
    protected override Task Apply(Product x, ProductDto d, int sort, CancellationToken ct) { x.Apply(d, Clock.UtcNow); return Task.CompletedTask; }

    /// <summary>Silinen ürün tüm menülerden çıkarılır.</summary>
    public override async Task RemoveAsync(IAggregateRoot root, CancellationToken ct)
    {
        foreach (var m in await Db.Menus.ToListAsync(ct)) m.RemoveProduct(root.Key);
        await base.RemoveAsync(root, ct);
    }
}

public sealed class MenuStore(IAppDbContext db, IClock clock) : CollectionStore<Menu, MenuDto>(db, clock)
{
    public override string Name => "menus";
    public override string Perm => Permissions.Menus;
    protected override DbSet<Menu> Set => Db.Menus;
    protected override Menu Create(string id) => Menu.Create(id);
    protected override MenuDto ToDto(Menu x) => x.ToDto();

    protected override async Task Apply(Menu x, MenuDto d, int sort, CancellationToken ct)
    {
        var products = (await Db.Products.Select(p => p.Id).ToListAsync(ct)).ToHashSet();
        foreach (var p in Db.Products.Local) products.Add(p.Id);
        x.Apply(d, sort, products);
    }

    /// <summary>Silinen menü şubelerden ayrılır.</summary>
    public override async Task RemoveAsync(IAggregateRoot root, CancellationToken ct)
    {
        foreach (var b in await Db.Branches.Where(b => b.MenuId == root.Key).ToListAsync(ct)) b.DetachMenu(root.Key);
        await base.RemoveAsync(root, ct);
    }
}

public sealed class ToppingStore(IAppDbContext db, IClock clock) : CollectionStore<Topping, ToppingDto>(db, clock)
{
    public override string Name => "toppings";
    public override string Perm => Permissions.Menus;
    protected override DbSet<Topping> Set => Db.Toppings;
    protected override Topping Create(string id) => Topping.Create(id);
    protected override ToppingDto ToDto(Topping x) => x.ToDto();
    protected override Task Apply(Topping x, ToppingDto d, int sort, CancellationToken ct) { x.Apply(d, sort); return Task.CompletedTask; }
}

public sealed class SupplierStore(IAppDbContext db, IClock clock) : CollectionStore<Supplier, SupplierDto>(db, clock)
{
    public override string Name => "suppliers";
    public override string Perm => Permissions.Suppliers;
    protected override DbSet<Supplier> Set => Db.Suppliers;
    protected override Supplier Create(string id) => Supplier.Create(id);
    protected override SupplierDto ToDto(Supplier x) => x.ToDto();
    protected override Task Apply(Supplier x, SupplierDto d, int sort, CancellationToken ct) { x.Apply(d, sort); return Task.CompletedTask; }
}

public sealed class SupplierItemStore(IAppDbContext db, IClock clock) : CollectionStore<SupplierItem, SupplierItemDto>(db, clock)
{
    public override string Name => "supplierItems";
    public override string Perm => Permissions.Suppliers;
    protected override DbSet<SupplierItem> Set => Db.SupplierItems;
    protected override SupplierItem Create(string id) => SupplierItem.Create(id);
    protected override SupplierItemDto ToDto(SupplierItem x) => x.ToDto();

    protected override async Task Apply(SupplierItem x, SupplierItemDto d, int sort, CancellationToken ct)
    {
        var ingredient = string.IsNullOrEmpty(d.IngredientId) ? null
            : await Db.Ingredients.AnyAsync(i => i.Id == d.IngredientId, ct) || Db.Ingredients.Local.Any(i => i.Id == d.IngredientId) ? d.IngredientId : null;
        var suppliers = (await Db.Suppliers.Select(s => s.Id).ToListAsync(ct)).Concat(Db.Suppliers.Local.Select(s => s.Id)).ToHashSet();
        x.Update(Mapping.Need(d.Name, "name"), ingredient, Mapping.ParseDate(d.Date), sort,
            (d.Prices ?? []).Where(p => p.Value is not null).ToDictionary(p => p.Key, p => p.Value!.Value), suppliers);
    }
}

public sealed class ScenarioStore(IAppDbContext db, IClock clock) : CollectionStore<Scenario, ScenarioDto>(db, clock)
{
    public override string Name => "scenarios";
    public override string Perm => Permissions.Settings;
    protected override DbSet<Scenario> Set => Db.Scenarios;
    protected override Scenario Create(string id) => Scenario.Create(id);
    protected override ScenarioDto ToDto(Scenario x) => x.ToDto();
    protected override Task Apply(Scenario x, ScenarioDto d, int sort, CancellationToken ct) { x.Apply(d, Clock.Today); return Task.CompletedTask; }
}

/// <summary>Tekil belgeler: ayarlar (nesne), satış adetleri (menü → ürün → adet), veri kontrol kayıtları (dizi).</summary>
public abstract class DocumentStore(IAppDbContext db, IClock clock) : ICollectionStore
{
    protected IAppDbContext Db { get; } = db;
    public abstract string Name { get; }
    public string Perm => Permissions.Settings;
    public bool IsSingle => true;

    public async Task<IAggregateRoot?> FindAsync(string id, CancellationToken ct) => await Db.Documents.FindAsync([Name], ct);

    public JsonNode? ToJson(IAggregateRoot root) => JsonNode.Parse(((AppDocument)root).Json);

    public async Task<IAggregateRoot> ApplyAsync(IAggregateRoot? existing, string id, JsonElement body, int sort, CancellationToken ct)
    {
        var json = await Clean(body, ct);
        var doc = (AppDocument?)existing;
        if (doc is null) Db.Documents.Add(doc = AppDocument.Create(Name, json, clock.UtcNow));
        else doc.Replace(json, clock.UtcNow);
        return doc;
    }

    protected abstract Task<string> Clean(JsonElement body, CancellationToken ct);

    public Task RemoveAsync(IAggregateRoot root, CancellationToken ct) => throw new DomainException("Bu belge silinemez");

    public async Task<List<(string Id, int Version)>> VersionsAsync(CancellationToken ct) =>
        (await Db.Documents.AsNoTracking().Where(d => d.Id == Name).Select(d => d.Version).ToListAsync(ct)).Select(v => (Name, v)).ToList();
}

public sealed class SettingsStore(IAppDbContext db, IClock clock) : DocumentStore(db, clock)
{
    public override string Name => AppDocument.Settings;

    protected override Task<string> Clean(JsonElement body, CancellationToken ct) =>
        Task.FromResult(body.ValueKind == JsonValueKind.Object ? body.GetRawText() : throw new DomainException("Gövde (JSON) eksik"));
}

public sealed class SalesStore(IAppDbContext db, IClock clock) : DocumentStore(db, clock)
{
    public override string Name => AppDocument.Sales;

    /// <summary>Yalnızca var olan menü ve ürünler, pozitif tam sayı adetler.</summary>
    protected override async Task<string> Clean(JsonElement body, CancellationToken ct)
    {
        var menus = (await Db.Menus.Select(m => m.Id).ToListAsync(ct)).ToHashSet();
        var products = (await Db.Products.Select(p => p.Id).ToListAsync(ct)).ToHashSet();
        var result = new JsonObject();
        if (body.ValueKind == JsonValueKind.Object)
        {
            foreach (var m in body.EnumerateObject().Where(m => menus.Contains(m.Name) && m.Value.ValueKind == JsonValueKind.Object))
            {
                var byProduct = new JsonObject();
                foreach (var p in m.Value.EnumerateObject())
                    if (products.Contains(p.Name) && p.Value.ValueKind == JsonValueKind.Number && p.Value.GetDecimal() > 0)
                        byProduct[p.Name] = (int)Math.Round(p.Value.GetDecimal(), MidpointRounding.AwayFromZero);
                if (byProduct.Count > 0) result[m.Name] = byProduct;
            }
        }
        return result.ToJsonString(Json.Options);
    }
}

public sealed class ImportIssuesStore(IAppDbContext db, IClock clock) : DocumentStore(db, clock)
{
    public override string Name => AppDocument.ImportIssues;

    protected override Task<string> Clean(JsonElement body, CancellationToken ct)
    {
        if (body.ValueKind != JsonValueKind.Array) throw new DomainException("Dizi bekleniyor");
        static string S(JsonElement e, string k, int max) =>
            e.ValueKind == JsonValueKind.Object && e.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString()!.Length > max ? v.GetString()![..max] : v.GetString()!) : "";
        var list = new JsonArray(body.EnumerateArray().Select(i => (JsonNode)new JsonObject
        {
            ["level"] = S(i, "level", 10), ["area"] = S(i, "area", 200), ["item"] = S(i, "item", 300), ["message"] = S(i, "message", 100_000),
        }).ToArray());
        return Task.FromResult(list.ToJsonString(Json.Options));
    }
}
