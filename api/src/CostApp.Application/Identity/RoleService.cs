using CostApp.Application.Abstractions;
using CostApp.Application.Audit;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Identity;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Identity;

/// <summary>Rol tanımları (yalnızca yönetici değiştirir) ve yetki kararları için katalog.</summary>
public sealed class RoleService(IAppDbContext db, IAppCache cache, AuditLog audit)
{
    private const string Key = "roles";

    public async Task<RoleCatalog> CatalogAsync(CancellationToken ct = default)
    {
        var rows = await cache.GetOrSetAsync(Key, async c =>
            (await db.Roles.AsNoTracking().OrderBy(r => r.SortOrder).ThenBy(r => r.Label).ToListAsync(c))
                .Select(r => new StoredRole(r.Id, r.Label, r.Description, r.Perms)).ToList(), TimeSpan.FromHours(1), ct: ct);
        return new RoleCatalog(rows);
    }

    public static object ToDto(RoleDefinition r) => new { id = r.Id, label = r.Label, description = r.Description, perms = r.Perms, builtin = r.Builtin, customized = r.Customized };

    public async Task<List<object>> ListAsync(CancellationToken ct) => [.. (await CatalogAsync(ct)).All.Select(ToDto)];

    public sealed record SaveRole(string? Label, string? Description, List<string>? Perms);

    public async Task<List<object>> SaveAsync(string? id, SaveRole body, CancellationToken ct)
    {
        if (id == Role.Admin) throw new DomainException("Yönetici rolü her zaman tüm yetkilere sahiptir; değiştirilemez");
        var catalog = await CatalogAsync(ct);
        var before = id is null ? null : catalog.Get(id) ?? throw new NotFoundException("Rol bulunamadı");
        var label = (body.Label ?? before?.Label ?? "").Trim();
        if (label.Length == 0) throw new DomainException("Rol adı boş olamaz");
        if (label.Length > 100) label = label[..100];
        var tr = System.Globalization.CultureInfo.GetCultureInfo("tr-TR");
        if (catalog.All.Any(r => r.Id != id && string.Equals(r.Label.ToLower(tr), label.ToLower(tr), StringComparison.Ordinal)))
            throw new ConflictException("Bu adla bir rol zaten var");
        var description = (body.Description ?? before?.Description ?? "").Trim();
        var perms = Permissions.Clean(body.Perms ?? before?.Perms?.ToList() ?? []);
        var rid = id ?? $"r_{Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(6)).ToLowerInvariant()}";

        var row = await db.Roles.FindAsync([rid], ct);
        if (row is null) db.Roles.Add(Role.Create(rid, label, description, perms));
        else row.Update(label, description, perms);

        if (before is null)
            audit.Add("create", "roles", rid, label, [new Change("Rol oluşturuldu"), .. PermDiff([], perms)]);
        else
        {
            var changes = PermDiff(before.Perms, perms);
            if (before.Label != label) changes.Insert(0, Change.Of("Ad", before.Label, label));
            if (before.Description != description) changes.Add(Change.Of("Açıklama", before.Description, description));
            if (changes.Count > 0) audit.Add("update", "roles", rid, label, changes);
        }
        await db.SaveChangesAsync(ct);
        await cache.RemoveAsync(Key, ct);
        return await ListAsync(ct);
    }

    /// <summary>Eklenen rolü siler; varsayılan rolü kodda tanımlı haline döndürür.</summary>
    public async Task<List<object>> DeleteAsync(string id, CancellationToken ct)
    {
        if (id == Role.Admin) throw new DomainException("Yönetici rolü silinemez");
        var catalog = await CatalogAsync(ct);
        var before = catalog.Get(id) ?? throw new NotFoundException("Rol bulunamadı");
        var builtin = RoleCatalog.IsBuiltin(id);
        if (!builtin)
        {
            var n = await db.Users.CountAsync(u => u.Role == id, ct);
            if (n > 0) throw new ConflictException($"Bu rolde {n} kullanıcı var; önce kullanıcılara başka rol verin");
        }
        if (await db.Roles.FindAsync([id], ct) is { } row) db.Roles.Remove(row);
        if (builtin)
        {
            var def = RoleCatalog.Defaults[id];
            audit.Add("reset", "roles", id, before.Label, [new Change("Varsayılan yetkilere döndürüldü"), .. PermDiff(before.Perms, def.Perms)]);
        }
        else audit.Add("delete", "roles", id, before.Label);
        await db.SaveChangesAsync(ct);
        await cache.RemoveAsync(Key, ct);
        return await ListAsync(ct);
    }

    private static List<Change> PermDiff(IEnumerable<string> before, IEnumerable<string> after)
    {
        var b = before.ToHashSet();
        var a = after.ToHashSet();
        return
        [
            .. Permissions.All.Where(p => a.Contains(p) && !b.Contains(p)).Select(p => Change.Of($"Yetki: {Permissions.Labels[p]}", "Yok", "Var")),
            .. Permissions.All.Where(p => b.Contains(p) && !a.Contains(p)).Select(p => Change.Of($"Yetki: {Permissions.Labels[p]}", "Var", "Yok")),
        ];
    }
}
