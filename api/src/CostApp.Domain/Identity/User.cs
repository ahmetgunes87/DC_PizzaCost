using System.Globalization;
using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Identity;

/// <summary>Kullanıcı hesabı. Yetki varsayılan role göre; şubeye özel rol ve erişilebilen şubeler ayrıca tanımlanabilir.</summary>
public sealed class User : AggregateRoot<string>
{
    private static readonly CultureInfo Tr = CultureInfo.GetCultureInfo("tr-TR");

    public string Username { get; private set; } = "";
    public string DisplayName { get; private set; } = "";
    public string Role { get; private set; } = "";
    public string PasswordHash { get; private set; } = "";
    public bool Active { get; private set; } = true;
    public bool MustChangePassword { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public DateTime? LastLoginAt { get; private set; }
    /// <summary>Erişebildiği şubeler; boş = tümü.</summary>
    public List<string> Branches { get; private set; } = [];
    /// <summary>Şubeye özel rol: şubeId → rolId.</summary>
    public Dictionary<string, string> BranchRoles { get; private set; } = [];
    public string? Email { get; private set; }
    public string? NotifyPrefs { get; private set; }
    public string? UiPrefs { get; private set; }

    private User() { }

    public static string NormalizeUsername(string? u) => (u ?? "").Trim().ToLower(Tr);

    public static User Create(string id, string username, string? displayName, string role, string passwordHash, bool mustChangePassword, RoleCatalog roles, DateTime now)
    {
        var name = NormalizeUsername(username);
        if (!System.Text.RegularExpressions.Regex.IsMatch(name, "^[a-z0-9._@-]{3,100}$"))
            throw new DomainException("Kullanıcı adı 3–100 karakter; harf, rakam ve . _ - @ içerebilir (Türkçe karakter olmadan)");
        if (!roles.Exists(role)) throw new DomainException("Geçersiz rol");
        return new User
        {
            Id = id, Username = name, DisplayName = Trim(displayName, 200) ?? name, Role = role, PasswordHash = passwordHash,
            MustChangePassword = mustChangePassword, CreatedAt = now,
        };
    }

    public bool IsAdmin => Role == Identity.Role.Admin;

    public void Rename(string? displayName) => DisplayName = Trim(displayName, 200) ?? DisplayName;

    public void ChangeRole(string role, RoleCatalog roles)
    {
        if (!roles.Exists(role)) throw new DomainException("Geçersiz rol");
        Role = role;
    }

    public void SetActive(bool active) => Active = active;

    public void SetBranches(IEnumerable<string>? branches) => Branches = branches?.Select(b => b.Length > 64 ? b[..64] : b).Distinct().Take(100).ToList() ?? [];

    /// <summary>Şubeye özel roller: geçerli rol olmalı, yönetici şubeye özel verilemez.</summary>
    public void SetBranchRoles(IReadOnlyDictionary<string, string?>? map, RoleCatalog roles)
    {
        var next = new Dictionary<string, string>();
        foreach (var (branch, role) in (map ?? new Dictionary<string, string?>()).Take(100))
        {
            if (string.IsNullOrEmpty(role)) continue;
            if (!roles.Exists(role)) throw new DomainException("Geçersiz rol");
            if (role == Identity.Role.Admin) throw new DomainException("Yönetici rolü şubeye özel verilemez; varsayılan rol olarak verin");
            next[branch.Length > 64 ? branch[..64] : branch] = role;
        }
        BranchRoles = next;
    }

    public void SetPassword(string hash, bool mustChange)
    {
        PasswordHash = hash;
        MustChangePassword = mustChange;
    }

    public void RecordLogin(DateTime now) => LastLoginAt = now;

    public void SetUiPrefs(string json) => UiPrefs = json;

    public void SetNotifications(string? email, string? prefsJson)
    {
        Email = Trim(email, 200);
        NotifyPrefs = prefsJson;
    }

    /// <summary>Bir şubedeki geçerli rol: yönetici her şubede yöneticidir; şubeye özel rol varsa o, yoksa varsayılan rol.</summary>
    public string EffectiveRole(string? branch, RoleCatalog roles)
    {
        if (IsAdmin) return Identity.Role.Admin;
        return branch is not null && BranchRoles.TryGetValue(branch, out var r) && roles.Exists(r) && r != Identity.Role.Admin ? r : Role;
    }

    /// <summary>Şube listesi boşsa tüm şubelere erişir; yöneticiler her zaman tümüne.</summary>
    public bool CanAccessBranch(string branch) => IsAdmin || Branches.Count == 0 || Branches.Contains(branch);

    public bool CanIn(string perm, string branch, RoleCatalog roles) => CanAccessBranch(branch) && roles.Can(EffectiveRole(branch, roles), perm);

    private static string? Trim(string? v, int max)
    {
        var t = v?.Trim();
        return string.IsNullOrEmpty(t) ? null : t.Length > max ? t[..max] : t;
    }
}

/// <summary>Parola kuralı: en az 8 karakter, en az bir harf ve bir rakam.</summary>
public static class PasswordPolicy
{
    public const int MinLength = 8;

    public static void Check(string? pw)
    {
        if (pw is null || pw.Length < MinLength) throw new DomainException($"Şifre en az {MinLength} karakter olmalı");
        if (!pw.Any(c => char.IsLetter(c)) || !pw.Any(char.IsDigit)) throw new DomainException("Şifre en az bir harf ve bir rakam içermeli");
    }
}
