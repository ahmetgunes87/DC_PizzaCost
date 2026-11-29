using System.Security.Cryptography;
using CostApp.Application.Abstractions;

namespace CostApp.Infrastructure.Security;

/// <summary>PBKDF2-SHA256 parola özeti: "pbkdf2$sha256$tur$tuz$özet" (base64). Karşılaştırma sabit sürelidir.</summary>
internal sealed class PasswordHasher : IPasswordHasher
{
    private const int Iterations = 210_000;
    private static readonly string Dummy = Build(new byte[16], new byte[32], Iterations);

    public string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var key = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, 32);
        return Build(salt, key, Iterations);
    }

    public bool Verify(string password, string? stored)
    {
        // kayıt yoksa da aynı işi yap (kullanıcı adı tahminini zorlaştırır)
        var parts = (stored ?? Dummy).Split('$');
        if (parts is not ["pbkdf2", "sha256", var iter, var salt, var hash] || !int.TryParse(iter, out var n)) return false;
        var expected = Convert.FromBase64String(hash);
        var key = Rfc2898DeriveBytes.Pbkdf2(password, Convert.FromBase64String(salt), n, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(key, expected) && stored is not null;
    }

    private static string Build(byte[] salt, byte[] key, int iterations) =>
        $"pbkdf2$sha256${iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(key)}";
}
