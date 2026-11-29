using CostApp.Api.Infrastructure;
using CostApp.Application.Notifications;

namespace CostApp.Api.Endpoints;

/// <summary>Alarm ve bildirim e-postalarının SMTP ayarları (yalnızca yönetici; servis katmanı da denetler).</summary>
internal static class MailSettingsEndpoints
{
    public static void MapMailSettingsEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/settings/mail", async (MailSettingsService s, CancellationToken ct) => Results.Ok(await s.GetAsync(ct)));
        api.MapPut("/settings/mail", async (HttpContext ctx, MailSettingsService s, CancellationToken ct) => Results.Ok(await s.SaveAsync(await ctx.Request.ReadJson(), ct)));
        api.MapPost("/settings/mail/test", async (HttpContext ctx, MailSettingsService s, CancellationToken ct) => { await s.TestAsync(await ctx.Request.ReadJson(), ct); return Results.Ok(new { ok = true }); });
    }
}
