using CostApp.Domain.Identity;

namespace CostApp.Domain.Tests;

public class RoleCatalogTests
{
    [Fact]
    public void Kayitlar_varsayilanlari_degistirir_yonetici_her_zaman_tam_yetkili()
    {
        var c = new RoleCatalog([
            new StoredRole("admin", "Yönetici", null, []),
            new StoredRole("chef", "Mutfak şefi", null, ["recipes", "bilinmeyen"]),
            new StoredRole("r_x", "Özel", "d", ["orders"]),
        ]);
        Assert.True(c.Can("admin", Permissions.Users));
        Assert.False(c.Can("chef", Permissions.Reports));
        var chef = c.Get("chef")!;
        Assert.Equal("Mutfak şefi", chef.Label);
        Assert.Equal(["recipes"], chef.Perms);
        Assert.True(chef.Builtin && chef.Customized);
        Assert.False(c.Get("r_x")!.Builtin);
        Assert.True(c.Exists("r_x"));

        var defaults = new RoleCatalog(Array.Empty<StoredRole>());
        Assert.False(defaults.Exists("r_x"));
        Assert.True(defaults.Can("chef", Permissions.Reports));
    }

    [Fact]
    public void Sube_bazinda_rol_varsayilanin_yerine_gecer_yonetici_her_yerde_yonetici()
    {
        var roles = new RoleCatalog(Array.Empty<StoredRole>());
        var u = User.Create("u1", "ali", "Ali", "viewer", "x", false, roles, DateTime.UtcNow);
        u.SetBranchRoles(new Dictionary<string, string?> { ["beykoz"] = "chef" }, roles);
        Assert.Equal("chef", u.EffectiveRole("beykoz", roles));
        Assert.Equal("viewer", u.EffectiveRole("main", roles));
        Assert.True(u.CanIn(Permissions.Recipes, "beykoz", roles));
        Assert.False(u.CanIn(Permissions.Recipes, "main", roles));
        Assert.Throws<CostApp.Domain.Abstractions.DomainException>(() => u.SetBranchRoles(new Dictionary<string, string?> { ["beykoz"] = "admin" }, roles));
        u.SetBranches(["beykoz"]);
        Assert.False(u.CanAccessBranch("main"));
    }
}
