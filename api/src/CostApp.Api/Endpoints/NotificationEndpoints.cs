using CostApp.Api.Infrastructure;
using CostApp.Application.Abstractions;
using CostApp.Application.Notifications;
using CostApp.Domain.Identity;
using CostApp.Infrastructure.Mail;

namespace CostApp.Api.Endpoints;

internal static class NotificationEndpoints
{
    public static void MapNotificationEndpoints(this RouteGroupBuilder api, IWebHostEnvironment env)
    {
        api.MapGet("/notifications", async (NotificationService s, int? limit, CancellationToken ct) => Results.Ok(await s.ListAsync(limit, ct)));
        api.MapPost("/notifications/read", async (HttpContext ctx, NotificationService s, CancellationToken ct) => { await s.MarkReadAsync(await ctx.Request.ReadJson(), ct); return Results.Ok(new { ok = true }); });
        api.MapGet("/me/prefs", async (NotificationService s, CancellationToken ct) => Results.Ok(await s.GetPrefsAsync(ct)));
        api.MapPut("/me/prefs", async (HttpContext ctx, NotificationService s, CancellationToken ct) => Results.Ok(await s.SetPrefsAsync(await ctx.Request.ReadJson(), ct)));
        api.MapPost("/me/test-email", async (NotificationService s, CancellationToken ct) => { await s.SendTestMailAsync(ct); return Results.Ok(new { ok = true }); });
        api.MapPost("/alerts/run", async (AlertScheduler scheduler, IMailSender mail, CancellationToken ct) =>
            Results.Ok(new { created = await scheduler.RunNowAsync(ct), smtp = mail.Enabled })).RequirePerm(Permissions.Users);
        // yalnızca test ortamında: SMTP_HOST=json iken biriken e-postalar
        if (env.IsEnvironment("Testing"))
            api.MapGet("/testing/outbox", () => Results.Ok(SmtpMailSender.Outbox.Select(m => new { to = m.To, subject = m.Subject, text = m.Text })));
    }

    /// <summary>Değişiklik yapan başarılı API isteğinden sonra alarmlar (kısa gecikmeyle, birleştirilerek) yeniden değerlendirilir.</summary>
    public static IApplicationBuilder UseAlertTrigger(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        await next(ctx);
        var p = ctx.Request.Path;
        if (!HttpMethods.IsGet(ctx.Request.Method) && p.StartsWithSegments("/api") && ctx.Response.StatusCode < 400 &&
            !p.StartsWithSegments("/api/auth") && !p.StartsWithSegments("/api/notifications") && !p.StartsWithSegments("/api/me") && !p.StartsWithSegments("/api/alerts"))
            ctx.RequestServices.GetRequiredService<AlertScheduler>().Schedule();
    });
}
