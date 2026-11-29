namespace CostApp.Domain.Identity;

/// <summary>Yetkiler. Arayüzdeki karşılığı: src/lib/perms.ts.</summary>
public static class Permissions
{
    public const string Reports = "reports", Ingredients = "ingredients", Recipes = "recipes", Menus = "menus", Suppliers = "suppliers",
        Stock = "stock", Orders = "orders", OrdersDelete = "ordersDelete", Settings = "settings", Data = "data", Users = "users";

    public static readonly IReadOnlyList<string> All = [Reports, Ingredients, Recipes, Menus, Suppliers, Stock, Orders, OrdersDelete, Settings, Data, Users];

    /// <summary>Değişiklik geçmişinde gösterilen yetki adları.</summary>
    public static readonly IReadOnlyDictionary<string, string> Labels = new Dictionary<string, string>
    {
        [Reports] = "Maliyet ve raporları görme", [Ingredients] = "Hammaddeler", [Recipes] = "Reçeteler", [Menus] = "Menü fiyatları",
        [Suppliers] = "Tedarikçiler", [Stock] = "Stok", [Orders] = "Satış girişi", [OrdersDelete] = "Satış girişini silme",
        [Settings] = "Ayarlar", [Data] = "Yedekleme", [Users] = "Kullanıcı yönetimi",
    };

    /// <summary>Geçerli yetki listesi: bilinmeyenler atılır, sıra <see cref="All"/> ile aynı.</summary>
    public static IReadOnlyList<string> Clean(IEnumerable<string>? perms)
    {
        var set = perms?.ToHashSet() ?? [];
        return All.Where(set.Contains).ToList();
    }
}
