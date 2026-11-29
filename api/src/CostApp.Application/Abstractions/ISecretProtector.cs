namespace CostApp.Application.Abstractions;

/// <summary>Veritabanında saklanan gizli bilgileri (ör. SMTP şifresi) şifreler / çözer.</summary>
public interface ISecretProtector
{
    string Protect(string plain);
    /// <summary>Çözülemezse (anahtar değişmişse) null.</summary>
    string? Unprotect(string protectedText);
}

/// <summary>E-posta gönderim ayarları (çözülmüş, kullanıma hazır).</summary>
public sealed record MailConfig(string Host, int Port, string Security, string? Username, string? Password, string? From, string? AppUrl, string Source);

/// <summary>Geçerli e-posta ayarları: önce Ayarlar sayfasındaki kayıt, yoksa ortam değişkenleri (SMTP_*).</summary>
public interface IMailConfigProvider
{
    MailConfig? Current { get; }
    Task ReloadAsync(CancellationToken ct = default);
}
