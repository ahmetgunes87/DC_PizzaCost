using System.Collections.Concurrent;
using CostApp.Application.Abstractions;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Logging;
using MimeKit;

namespace CostApp.Infrastructure.Mail;

/// <summary>
/// SMTP ile e-posta. Ayarlar <see cref="IMailConfigProvider"/>'dan gelir (Ayarlar sayfası, yoksa SMTP_* ortam değişkenleri).
/// Sunucu adı "json" iken gönderilmez; mesajlar <see cref="Outbox"/>'ta birikir (testler için).
/// </summary>
public sealed class SmtpMailSender(IMailConfigProvider configs, ILogger<SmtpMailSender> log) : IMailSender
{
    public static readonly ConcurrentQueue<(string To, string Subject, string Text)> Outbox = new();

    public bool Enabled => configs.Current is not null;
    public string? AppUrl => configs.Current?.AppUrl;

    public async Task<bool> SendAsync(string to, string subject, string text, CancellationToken ct = default) =>
        await TrySendAsync(to, subject, text, ct) is null;

    public async Task<string?> TrySendAsync(string to, string subject, string text, CancellationToken ct = default)
    {
        var c = configs.Current;
        if (c is null) return "E-posta ayarlı değil";
        if (string.IsNullOrEmpty(to)) return "Alıcı yok";
        if (c.Host == "json") { Outbox.Enqueue((to, subject, text)); return null; }
        try
        {
            var msg = new MimeMessage();
            msg.From.Add(MailboxAddress.Parse(c.From is { Length: > 0 } f ? f : c.Username ?? "maliyet@localhost"));
            msg.To.Add(MailboxAddress.Parse(to));
            msg.Subject = subject;
            msg.Body = new TextPart("plain") { Text = text };
            using var smtp = new SmtpClient { Timeout = 30000 };
            var secure = c.Security switch
            {
                "ssl" => SecureSocketOptions.SslOnConnect,
                "starttls" => SecureSocketOptions.StartTls,
                "none" => SecureSocketOptions.None,
                _ => c.Port == 465 ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTlsWhenAvailable,
            };
            await smtp.ConnectAsync(c.Host, c.Port, secure, ct);
            if (!string.IsNullOrEmpty(c.Username)) await smtp.AuthenticateAsync(c.Username, c.Password ?? "", ct);
            await smtp.SendAsync(msg, ct);
            await smtp.DisconnectAsync(true, ct);
            return null;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogError("[alarm] e-posta gönderilemedi: {Message}", e.Message);
            return e.Message;
        }
    }
}
