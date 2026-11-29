using System.Collections.Concurrent;
using CostApp.Application.Abstractions;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MimeKit;

namespace CostApp.Infrastructure.Mail;

/// <summary>
/// SMTP ile e-posta (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE).
/// SMTP_HOST=json iken gönderilmez; mesajlar <see cref="Outbox"/>'ta birikir (testler için).
/// </summary>
public sealed class SmtpMailSender(IConfiguration config, ILogger<SmtpMailSender> log) : IMailSender
{
    public static readonly ConcurrentQueue<(string To, string Subject, string Text)> Outbox = new();

    private string? Host => config["SMTP_HOST"] ?? config["Mail:Host"];
    public bool Enabled => !string.IsNullOrWhiteSpace(Host);

    public async Task<bool> SendAsync(string to, string subject, string text, CancellationToken ct = default)
    {
        if (!Enabled || string.IsNullOrEmpty(to)) return false;
        if (Host == "json") { Outbox.Enqueue((to, subject, text)); return true; }
        try
        {
            var port = int.TryParse(config["SMTP_PORT"], out var p) ? p : 587;
            var user = config["SMTP_USER"];
            var msg = new MimeMessage();
            msg.From.Add(MailboxAddress.Parse(config["SMTP_FROM"] is { Length: > 0 } f ? f : user ?? "maliyet@localhost"));
            msg.To.Add(MailboxAddress.Parse(to));
            msg.Subject = subject;
            msg.Body = new TextPart("plain") { Text = text };
            using var smtp = new SmtpClient();
            var secure = config["SMTP_SECURE"] == "true" || port == 465 ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTlsWhenAvailable;
            await smtp.ConnectAsync(Host!, port, secure, ct);
            if (!string.IsNullOrEmpty(user)) await smtp.AuthenticateAsync(user, config["SMTP_PASS"] ?? "", ct);
            await smtp.SendAsync(msg, ct);
            await smtp.DisconnectAsync(true, ct);
            return true;
        }
        catch (Exception e)
        {
            log.LogError("[alarm] e-posta gönderilemedi: {Message}", e.Message);
            return false;
        }
    }
}
