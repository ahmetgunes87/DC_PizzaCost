using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Identity;

/// <summary>
/// Rol tanımı. Veritabanında yalnızca değiştirilmiş varsayılan roller ve sonradan eklenen roller durur;
/// kayıt silinirse varsayılan rol kodda tanımlı haline döner. Yönetici rolü her zaman tüm yetkilere sahiptir.
/// </summary>
public sealed class Role : AggregateRoot<string>
{
    public const string Admin = "admin";

    public string Label { get; private set; } = "";
    public string? Description { get; private set; }
    public List<string> Perms { get; private set; } = [];
    public int SortOrder { get; private set; }

    private Role() { }

    public static Role Create(string id, string label, string? description, IEnumerable<string> perms)
    {
        if (id == Admin) throw new DomainException("Yönetici rolü her zaman tüm yetkilere sahiptir; değiştirilemez");
        var r = new Role { Id = Guard.Required(id, "Rol kimliği gerekli", 20) };
        r.Update(label, description, perms);
        return r;
    }

    public void Update(string label, string? description, IEnumerable<string> perms)
    {
        Label = Guard.Required(label, "Rol adı boş olamaz", 100);
        Description = Guard.Optional(description, 400);
        Perms = [.. Permissions.Clean(perms)];
    }
}

/// <summary>Rolün okunan hali (varsayılan veya özelleştirilmiş).</summary>
public sealed record StoredRole(string Id, string Label, string? Description, IReadOnlyList<string> Perms);

public sealed record RoleDefinition(string Id, string Label, string Description, IReadOnlyList<string> Perms, bool Builtin, bool Customized);

/// <summary>Varsayılan roller ve veritabanındaki kayıtların birleşimi; yetki kararlarını verir.</summary>
public sealed class RoleCatalog
{
    public static readonly IReadOnlyDictionary<string, (string Label, string Description, string[] Perms)> Defaults =
        new Dictionary<string, (string, string, string[])>
        {
            [Role.Admin] = ("Yönetici", "Her şey: fiyat onayı, kullanıcılar, roller, ayarlar, yedekleme", [.. Permissions.All]),
            ["chef"] = ("Şef", "Ürün ve ara reçeteler (aktif/pasif, menüde göster dahil)", [Permissions.Reports, Permissions.Recipes]),
            ["purchasing"] = ("Satın alma", "Hammadde fiyatları, tedarikçiler, mal girişi, sayım, fire",
                [Permissions.Reports, Permissions.Ingredients, Permissions.Suppliers, Permissions.Stock]),
            ["cashier"] = ("Kasa / Servis", "Yalnızca satış girişi", [Permissions.Orders]),
            ["viewer"] = ("İzleyici", "Her şeyi görür, hiçbir şeyi değiştiremez", [Permissions.Reports]),
        };

    private readonly Dictionary<string, RoleDefinition> _roles;

    public RoleCatalog(IEnumerable<Role> stored) : this(stored.Select(r => new StoredRole(r.Id, r.Label, r.Description, r.Perms))) { }

    /// <summary>Veritabanındaki kayıtlar: varsayılan rolün kaydı onu değiştirir, diğerleri yeni roldür.</summary>
    public RoleCatalog(IEnumerable<StoredRole> stored)
    {
        _roles = Defaults.ToDictionary(d => d.Key, d => new RoleDefinition(d.Key, d.Value.Label, d.Value.Description, d.Value.Perms, true, false));
        foreach (var r in stored)
        {
            var builtin = Defaults.ContainsKey(r.Id);
            _roles[r.Id] = new RoleDefinition(r.Id, r.Label, r.Description ?? (builtin ? Defaults[r.Id].Description : ""),
                r.Id == Role.Admin ? Permissions.All : Permissions.Clean(r.Perms), builtin, builtin);
        }
    }

    public IReadOnlyList<RoleDefinition> All => [.. _roles.Values];
    public bool Exists(string? id) => id is not null && _roles.ContainsKey(id);
    public RoleDefinition? Get(string? id) => id is not null && _roles.TryGetValue(id, out var r) ? r : null;
    public string Label(string? id) => Get(id)?.Label ?? id ?? "";
    public bool Can(string? role, string perm) => Get(role)?.Perms.Contains(perm) == true;
    public static bool IsBuiltin(string id) => Defaults.ContainsKey(id);
}
