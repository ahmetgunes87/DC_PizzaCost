using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Identity;

/// <summary>Oturum: çerezdeki rastgele anahtarın SHA-256 özeti saklanır (anahtarın kendisi değil). Süre her gün kayar.</summary>
public sealed class Session : Entity<string>
{
    public string UserId { get; private set; } = "";
    public DateTime CreatedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }
    public DateTime LastSeenAt { get; private set; }
    public string? UserAgent { get; private set; }

    private Session() { }

    public static Session Start(string tokenHash, string userId, string? userAgent, DateTime now, TimeSpan lifetime) => new()
    {
        Id = tokenHash, UserId = userId, CreatedAt = now, LastSeenAt = now, ExpiresAt = now + lifetime,
        UserAgent = userAgent is { Length: > 300 } ? userAgent[..300] : userAgent,
    };

    public bool IsExpired(DateTime now) => ExpiresAt <= now;

    /// <summary>Günde bir kez son görülme ve bitiş süresi uzatılır; uzatıldıysa true.</summary>
    public bool Touch(DateTime now, TimeSpan lifetime)
    {
        if (now - LastSeenAt <= TimeSpan.FromDays(1)) return false;
        LastSeenAt = now;
        ExpiresAt = now + lifetime;
        return true;
    }
}
