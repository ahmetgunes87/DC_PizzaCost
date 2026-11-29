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
