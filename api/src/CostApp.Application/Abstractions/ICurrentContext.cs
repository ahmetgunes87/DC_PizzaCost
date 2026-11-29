namespace CostApp.Application.Abstractions;

/// <summary>İsteği yapan kullanıcı (oturum yoksa null).</summary>
public interface ICurrentUser
{
    string? Id { get; }
    string? DisplayName { get; }
    /// <summary>Seçili şubedeki geçerli rol.</summary>
    string? Role { get; }
    bool IsAuthenticated => Id is not null;
}

/// <summary>İsteğin şubesi (X-Branch başlığı; yoksa ana şube).</summary>
public interface ICurrentBranch
{
    string Id { get; }
}
