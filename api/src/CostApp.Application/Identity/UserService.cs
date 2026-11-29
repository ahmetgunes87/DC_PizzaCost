using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Audit;
using CostApp.Application.Common;
using CostApp.Application.Organization;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Identity;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Identity;

/// <summary>Ön yüzün kullanıcı biçimi.</summary>
public sealed record UserDto(string Id, string Username, string DisplayName, string Role, bool Active, bool MustChangePassword,
    string? CreatedAt, string? LastLoginAt, IReadOnlyList<string>? Branches, IReadOnlyDictionary<string, string> BranchRoles)
{
    public static UserDto From(User u) => new(u.Id, u.Username, u.DisplayName, u.Role, u.Active, u.MustChangePassword,
        u.CreatedAt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"), u.LastLoginAt?.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
        u.IsAdmin || u.Branches.Count == 0 ? null : u.Branches, u.IsAdmin ? new Dictionary<string, string>() : u.BranchRoles);
}

public sealed class UserService(IAppDbContext db, ICurrentUser me, RoleService roles, IPasswordHasher hasher, AuditLog audit, BranchService branches, IClock clock)
{
    public async Task<List<UserDto>> ListAsync(CancellationToken ct) =>
        [.. (await db.Users.AsNoTracking().OrderByDescending(u => u.Active).ThenBy(u => u.DisplayName).ToListAsync(ct)).Select(UserDto.From)];

    public sealed record CreateUser(string? Username, string? DisplayName, string? Role, string? Password);

    /// <summary>Yönetim ekranından kullanıcı ekleme: geçici şifreyle, ilk girişte değiştirmesi istenir.</summary>
    public async Task<UserDto> CreateAsync(CreateUser body, CancellationToken ct)
    {
        await GuardAdmin(body.Role, null, ct);
        var u = await CreateCore(body, mustChange: true, ct);
        audit.Add("user", "users", u.Id, u.Username, [Change.Of("Kullanıcı oluşturuldu", to: $"{u.DisplayName} · {(await roles.CatalogAsync(ct)).Label(u.Role)}")]);
        await db.SaveChangesAsync(ct);
        return UserDto.From(u);
    }

    /// <summary>Kullanıcıyı bağlama ekler (ilk kurulumda da kullanılır).</summary>
    internal async Task<User> CreateCore(CreateUser body, bool mustChange, CancellationToken ct)
    {
        PasswordPolicy.Check(body.Password);
        var name = User.NormalizeUsername(body.Username);
        if (await db.Users.AnyAsync(u => u.Username == name, ct)) throw new ConflictException("Bu kullanıcı adı zaten var");
        var u = User.Create(Guid.NewGuid().ToString(), name, body.DisplayName, body.Role ?? "", hasher.Hash(body.Password!), mustChange,
            await roles.CatalogAsync(ct), clock.UtcNow);
        db.Users.Add(u);
        return u;
    }

    /// <summary>Alan verilmemişse dokunulmaz; null = temizle.</summary>
    public async Task<UserDto> UpdateAsync(string id, JsonElement body, CancellationToken ct)
    {
        string? Str(string k) => body.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        bool Has(string k) => body.ValueKind == JsonValueKind.Object && body.TryGetProperty(k, out _);
        var role = Str("role");
        bool? active = body.TryGetProperty("active", out var a) && a.ValueKind is JsonValueKind.True or JsonValueKind.False ? a.GetBoolean() : null;
        await GuardAdmin(role, id, ct);
        if (id == me.Id && (active == false || (role is not null && role != (me.BaseRole ?? me.Role)) || Has("branchRoles")))
            throw new DomainException("Kendi rolünüzü değiştiremez veya kendinizi pasif yapamazsınız");

        var u = await db.Users.FindAsync([id], ct) ?? throw new NotFoundException("Kullanıcı bulunamadı");
        var catalog = await roles.CatalogAsync(ct);
        var before = UserDto.From(u);
        if (role is not null && !catalog.Exists(role)) throw new DomainException("Geçersiz rol");
        // son aktif yöneticiyi kilitlemeye izin verme
        if (u.IsAdmin && u.Active && ((role is not null && role != Role.Admin) || active == false) &&
            await db.Users.CountAsync(x => x.Role == Role.Admin && x.Active, ct) <= 1)
            throw new DomainException("Son aktif yönetici pasif yapılamaz veya rolü değiştirilemez");

        if (Has("displayName")) u.Rename(Str("displayName"));
        if (role is not null) u.ChangeRole(role, catalog);
        if (active is not null) u.SetActive(active.Value);
        if (Has("branches"))
            u.SetBranches(body.GetProperty("branches").ValueKind == JsonValueKind.Array
                ? body.GetProperty("branches").EnumerateArray().Select(x => x.ToString()) : null);
        if (Has("branchRoles"))
        {
            var br = body.GetProperty("branchRoles");
            if (br.ValueKind is not (JsonValueKind.Object or JsonValueKind.Null)) throw new DomainException("Geçersiz şube rolleri");
            u.SetBranchRoles(br.ValueKind == JsonValueKind.Null ? null
                : br.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : null), catalog);
        }
        if (active == false || (role is not null && role != before.Role)) await RevokeSessions(id, null, ct);

        var after = UserDto.From(u);
        var changes = new List<Change>();
        if (before.DisplayName != after.DisplayName) changes.Add(Change.Of("Ad", before.DisplayName, after.DisplayName));
        if (before.Role != after.Role) changes.Add(Change.Of("Rol", catalog.Label(before.Role), catalog.Label(after.Role)));
        if (before.Active != after.Active) changes.Add(Change.Of("Durum", before.Active ? "Aktif" : "Pasif", after.Active ? "Aktif" : "Pasif"));
        if (Json.Serialize(before.BranchRoles) != Json.Serialize(after.BranchRoles))
        {
            var list = await branches.ListAsync(ct);
            string Nm(string b) => list.FirstOrDefault(x => x.Id == b)?.Name ?? b;
            string Fmt(IReadOnlyDictionary<string, string> m) => m.Count == 0 ? "Yok" : string.Join(", ", m.Select(p => $"{Nm(p.Key)}: {catalog.Label(p.Value)}"));
            changes.Add(Change.Of("Şube rolleri", Fmt(before.BranchRoles), Fmt(after.BranchRoles)));
        }
        if (Json.Serialize(before.Branches) != Json.Serialize(after.Branches))
            changes.Add(Change.Of("Şubeler", before.Branches is null ? "Tümü" : string.Join(", ", before.Branches), after.Branches is null ? "Tümü" : string.Join(", ", after.Branches)));
        if (changes.Count > 0) audit.Add("user", "users", u.Id, u.Username, changes);
        await db.SaveChangesAsync(ct);
        return after;
    }

    public async Task ResetPasswordAsync(string id, string? password, CancellationToken ct)
    {
        await GuardAdmin(null, id, ct);
        PasswordPolicy.Check(password);
        var u = await db.Users.FindAsync([id], ct) ?? throw new NotFoundException("Kullanıcı bulunamadı");
        u.SetPassword(hasher.Hash(password!), mustChange: true);
        await RevokeSessions(id, null, ct);
        audit.Add("password", "users", id, changes: [new Change("Şifre sıfırlandı (geçici şifre)")]);
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Kullanıcının oturumlarını kapatır (isteğe bağlı olarak biri hariç).</summary>
    public async Task RevokeSessions(string userId, string? keepSessionId, CancellationToken ct) =>
        await db.Sessions.Where(s => s.UserId == userId && s.Id != (keepSessionId ?? "")).ExecuteDeleteAsync(ct);

    /// <summary>Yönetici olmayan (rolüne kullanıcı yetkisi verilmiş) biri yönetici oluşturamaz, yöneticiye dokunamaz.</summary>
    private async Task GuardAdmin(string? role, string? targetId, CancellationToken ct)
    {
        if (me.Role == Role.Admin) return;
        if (role == Role.Admin) throw new ForbiddenException("Yönetici rolünü yalnızca yöneticiler verebilir");
        if (targetId is not null && await db.Users.AnyAsync(u => u.Id == targetId && u.Role == Role.Admin, ct))
            throw new ForbiddenException("Yönetici hesaplarını yalnızca yöneticiler değiştirebilir");
    }

    // ---- kişisel arayüz tercihleri (sol menü düzeni …)
    private const int UiMax = 20000;

    public async Task<JsonNode> GetUiPrefsAsync(CancellationToken ct)
    {
        var raw = await db.Users.AsNoTracking().Where(u => u.Id == me.Id).Select(u => u.UiPrefs).FirstOrDefaultAsync(ct);
        try { return JsonNode.Parse(raw ?? "{}") as JsonObject ?? new JsonObject(); } catch (JsonException) { return new JsonObject(); }
    }

    public async Task<JsonNode> SetUiPrefsAsync(JsonElement prefs, CancellationToken ct)
    {
        if (prefs.ValueKind != JsonValueKind.Object) throw new DomainException("Geçersiz tercih");
        var json = prefs.GetRawText();
        if (json.Length > UiMax) throw new DomainException("Tercih verisi çok büyük");
        var u = await db.Users.FindAsync([me.Id!], ct) ?? throw new UnauthorizedAccessException();
        u.SetUiPrefs(json);
        await db.SaveChangesAsync(ct);
        return JsonNode.Parse(json)!;
    }
}
