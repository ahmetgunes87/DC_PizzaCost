using CostApp.Domain.Abstractions;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Api.Infrastructure;

/// <summary>Hataları ön yüzün beklediği { error, details } biçimine çevirir.</summary>
internal sealed class ErrorHandlingMiddleware(RequestDelegate next, ILogger<ErrorHandlingMiddleware> log)
{
    public async Task InvokeAsync(HttpContext ctx)
    {
        try
        {
            await next(ctx);
        }
        catch (Exception e) when (!ctx.Response.HasStarted)
        {
            var (status, message, details) = e switch
            {
                CostApp.Application.Abstractions.AiException ai => (ai.Status, ai.Message, null),
                CostApp.Application.Notifications.BadGatewayException bg => (502, bg.Message, null),
                NotFoundException nf => (404, nf.Message, null),
                CostApp.Application.Identity.UnauthorizedLoginException l => (401, l.Message, null),
                CostApp.Application.Identity.TooManyRequestsException t => (429, t.Message, null),
                PayloadTooLargeException p => (413, p.Message, null),
                ConflictException c => (409, c.Message, c.Details),
                ForbiddenException f => (403, f.Message, null),
                UnauthorizedAccessException => (401, "Oturum açmanız gerekiyor", null),
                DomainException d => (400, d.Message, null),
                DbUpdateConcurrencyException => (409, "Bu kayıt siz düzenlerken başka bir kullanıcı tarafından değiştirildi", (object?)null),
                BadHttpRequestException b => (b.StatusCode, "Geçersiz istek", null),
                System.Text.Json.JsonException => (400, "Geçersiz JSON", null),
                _ => (500, "Beklenmeyen bir hata oluştu", null),
            };
            // beklenen yanıtlar (yapay zeka kapalı, SMTP hatası) uyarı; diğer 5xx hata olarak yazılır
            if (e is DomainException && status >= 500) log.LogWarning("[api] {Path}: {Message}", ctx.Request.Path, e.Message);
            else if (status >= 500) log.LogError(e, "[api] {Method} {Path}", ctx.Request.Method, ctx.Request.Path);
            ctx.Response.StatusCode = status;
            if (details is null) await ctx.Response.WriteAsJsonAsync(new { error = message });
            else await ctx.Response.WriteAsJsonAsync(new { error = message, details });
        }
    }
}
