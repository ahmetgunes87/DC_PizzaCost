namespace CostApp.Application.Abstractions;

/// <summary>İsteği yapan kullanıcı (oturum yoksa null).</summary>
public interface ICurrentUser
{
    string? Id { get; }
    string? Username { get; }
    string? DisplayName { get; }
    /// <summary>Seçili şubedeki geçerli rol.</summary>
    string? Role { get; }
    /// <summary>Kullanıcının varsayılan rolü (şubeden bağımsız).</summary>
    string? BaseRole { get; }
    bool IsAuthenticated => Id is not null;
    /// <summary>Değişiklik kaydındaki ad: "Görünen ad (kullanıcı adı)".</summary>
    string? AuditName => Id is null ? null : $"{DisplayName} ({Username})";
}

/// <summary>İsteğin şubesi (X-Branch başlığı; yoksa ana şube).</summary>
public interface ICurrentBranch
{
    string Id { get; }
}

/// <summary>İstekten bağımsız işlerde (alarm değerlendirmesi, haftalık rapor) şube seçimi; HTTP şubesinden önceliklidir.</summary>
public sealed class BranchOverride
{
    public string? Id { get; set; }

    public async Task<T> RunAsync<T>(string branchId, Func<Task<T>> work)
    {
        var prev = Id;
        Id = branchId;
        try { return await work(); }
        finally { Id = prev; }
    }
}
