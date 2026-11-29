using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using CostApp.Application.Abstractions;
using CostApp.Application.Audit;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Identity;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Identity;

/// <summary>Giriş, çıkış, ilk kurulum ve oturum doğrulama.</summary>
public sealed class AuthService(IAppDbContext db, UserService users, RoleService roles, IPasswordHasher hasher, AuditLog audit, SetupCode setup,
    LoginThrottle throttle, IClock clock)
{
    public static readonly TimeSpan SessionLifetime = TimeSpan.FromDays(7);

    public sealed record SessionResult(string Token, UserDto User, List<object> Roles);

    public static string Hash(string token) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    public async Task<SessionResult> SetupAsync(string? code, UserService.CreateUser body, string? userAgent, CancellationToken ct)
    {
        setup.Check(code);
        var u = await users.CreateCore(body with { Role = Role.Admin }, mustChange: false, ct);
        var token = StartSession(u, userAgent);
        audit.Add("create", "users", u.Id, u.Username, [new Common.Change("İlk yönetici hesabı oluşturuldu")], u.Id, $"{u.DisplayName} ({u.Username})");
        await db.SaveChangesAsync(ct);
        setup.Finish();
        return new SessionResult(token, UserDto.From(u), await roles.ListAsync(ct));
    }

    public async Task<SessionResult> LoginAsync(string? username, string? password, string? ip, string? userAgent, CancellationToken ct)
    {
        var key = $"{(username ?? "").ToLowerInvariant()}|{ip}";
        throttle.Check(key);
        var name = User.NormalizeUsername(username);
        var u = await db.Users.FirstOrDefaultAsync(x => x.Username == name, ct);
        // kullanıcı yoksa da aynı sürede yanıt ver (kullanıcı adı tahminini zorlaştırır)
        var ok = hasher.Verify(password ?? "", u?.PasswordHash);
        if (u is null || !ok)
        {
            throttle.Fail(key);
            throw new UnauthorizedLoginException("Kullanıcı adı veya şifre hatalı");
        }
        if (!u.Active) throw new ForbiddenException("Bu kullanıcı pasif. Yöneticinize başvurun.");
        throttle.Clear(key);
        var token = StartSession(u, userAgent);
        audit.Add("login", "users", u.Id, u.Username, userId: u.Id, userName: $"{u.DisplayName} ({u.Username})");
        await db.SaveChangesAsync(ct);
        return new SessionResult(token, UserDto.From(u), await roles.ListAsync(ct));
    }

    private string StartSession(User u, string? userAgent)
    {
        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        var now = clock.UtcNow;
        db.Sessions.Add(Session.Start(Hash(token), u.Id, userAgent, now, SessionLifetime));
        u.RecordLogin(now);
        return token;
    }

    public async Task LogoutAsync(string? token, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(token)) return;
        var h = Hash(token);
        await db.Sessions.Where(s => s.Id == h).ExecuteDeleteAsync(ct);
    }

    public sealed record ActiveSession(User User, bool Renewed);

    /// <summary>Çerezdeki oturumu doğrular; süre günde bir kayar. Süresi dolmuş oturumlar arada temizlenir.</summary>
    public async Task<ActiveSession?> ValidateAsync(string? token, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(token)) return null;
        var h = Hash(token);
        var now = clock.UtcNow;
        var s = await db.Sessions.FirstOrDefaultAsync(x => x.Id == h, ct);
        if (s is null || s.IsExpired(now)) return null;
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == s.UserId, ct);
        if (u is null || !u.Active) return null;
        var renewed = s.Touch(now, SessionLifetime);
        if (renewed)
        {
            await db.SaveChangesAsync(ct);
            await db.Sessions.Where(x => x.ExpiresAt < now).ExecuteDeleteAsync(ct);
        }
        return new ActiveSession(u, renewed);
    }

    public async Task ChangePasswordAsync(User me, string? current, string? password, string currentToken, CancellationToken ct)
    {
        if (!hasher.Verify(current ?? "", me.PasswordHash)) throw new DomainException("Mevcut şifre hatalı");
        if (current == password) throw new DomainException("Yeni şifre eskisiyle aynı olamaz");
        PasswordPolicy.Check(password);
        var u = await db.Users.FindAsync([me.Id], ct) ?? throw new NotFoundException("Kullanıcı bulunamadı");
        u.SetPassword(hasher.Hash(password!), mustChange: false);
        await users.RevokeSessions(u.Id, Hash(currentToken), ct);
        audit.Add("password", "users", u.Id, u.Username, [new Common.Change("Kendi şifresini değiştirdi")]);
        await db.SaveChangesAsync(ct);
    }

    public bool SetupRequired => setup.Required;

    /// <summary>Hiç kullanıcı yoksa kurulum kodu üretir.</summary>
    public async Task PrepareSetupAsync(CancellationToken ct) => setup.Prepare(await db.Users.AnyAsync(ct));

    private static string Base64Url(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

/// <summary>Giriş başarısız (API'de 401).</summary>
public sealed class UnauthorizedLoginException(string message) : DomainException(message);

/// <summary>
/// İlk kurulum kodu: hiç kullanıcı yokken üretilir ve sunucudaki dosyaya yazılır (yalnızca sunucuya erişebilen kişi bilir).
/// </summary>
public sealed class SetupCode(string filePath)
{
    // karıştırılabilecek karakterler (0/O, 1/I/L) yok
    private const string Alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private string? _code;
    public bool Required => _code is not null;
    public string FilePath => filePath;

    public void Prepare(bool hasUsers)
    {
        if (hasUsers) { Finish(); return; }
        // Dosyada geçerli bir kod varsa korunur: IIS uygulamayı yeniden başlattığında (veya iki süreç aynı anda
        // çalıştığında) kod değişmez, herkes dosyadaki aynı kodu kullanır.
        _code = ReadFile();
        if (_code is not null) return;
        _code = RandomNumberGenerator.GetString(Alphabet, 8);
        Directory.CreateDirectory(Path.GetDirectoryName(filePath)!);
        File.WriteAllText(filePath, $"Maliyet Yönetimi — ilk kurulum kodu\n\n{_code}\n\nUygulamayı açın, \"İlk kurulum\" ekranında bu kodu girerek yönetici hesabını oluşturun.\nKod tek kullanımlıktır; hesap oluşunca bu dosya silinir.\n");
    }

    public void Check(string? code)
    {
        if (_code is null) throw new DomainException("Kurulum zaten tamamlanmış");
        var expected = ReadFile() ?? _code; // başka bir süreç dosyayı yenilediyse dosyadaki geçerlidir
        var a = Encoding.UTF8.GetBytes(Normalize(code));
        if (!CryptographicOperations.FixedTimeEquals(a, Encoding.UTF8.GetBytes(expected))) throw new ForbiddenException("Kurulum kodu hatalı");
    }

    private static string Normalize(string? code) =>
        new string((code ?? "").Where(c => !char.IsWhiteSpace(c) && c != '-').ToArray()).ToUpperInvariant();

    /// <summary>Dosyadaki kodu okur (başlık satırı hariç, 8 karakterlik ilk satır).</summary>
    private string? ReadFile()
    {
        try
        {
            if (!File.Exists(filePath)) return null;
            return File.ReadAllLines(filePath).Select(l => l.Trim().ToUpperInvariant())
                .FirstOrDefault(l => l.Length == 8 && l.All(c => char.IsAsciiLetterOrDigit(c)));
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    public void Finish()
    {
        _code = null;
        if (File.Exists(filePath)) File.Delete(filePath);
    }
}

/// <summary>Kullanıcı adı + IP başına 5 hatalı denemeden sonra 1 dakika bekleme.</summary>
public sealed class LoginThrottle
{
    private readonly ConcurrentDictionary<string, (int N, DateTime Until)> _failures = new();

    public void Check(string key)
    {
        if (_failures.TryGetValue(key, out var f) && f.Until > DateTime.UtcNow)
            throw new TooManyRequestsException($"Çok fazla hatalı deneme. {(int)Math.Ceiling((f.Until - DateTime.UtcNow).TotalSeconds)} saniye sonra tekrar deneyin.");
    }

    public void Fail(string key) => _failures.AddOrUpdate(key, _ => (1, DateTime.MinValue),
        (_, f) => f.N + 1 >= 5 ? (0, DateTime.UtcNow.AddMinutes(1)) : (f.N + 1, f.Until));

    public void Clear(string key) => _failures.TryRemove(key, out _);
}

public sealed class TooManyRequestsException(string message) : DomainException(message);
