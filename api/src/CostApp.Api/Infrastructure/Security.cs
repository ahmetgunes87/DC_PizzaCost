namespace CostApp.Api.Infrastructure;

internal static class Security
{
    /// <summary>
    /// CSRF koruması: veri değiştiren API isteklerinde özel başlık zorunlu (başka siteler bu başlığı gönderemez).
    /// Güvenlik başlıkları her yanıtta.
    /// </summary>
    public static IApplicationBuilder UseCostAppSecurity(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        ctx.Response.Headers.XContentTypeOptions = "nosniff";
        ctx.Response.Headers["Referrer-Policy"] = "same-origin";
        var req = ctx.Request;
        // API yanıtları kullanıcıya ve seçili şubeye (X-Branch) özel: tarayıcı/ara katman önbelleğe almasın
        if (req.Path.StartsWithSegments("/api") && !req.Path.StartsWithSegments("/api/images"))
        {
            ctx.Response.Headers.CacheControl = "no-store";
            ctx.Response.Headers.Vary = "X-Branch, Cookie";
        }
        if (req.Path.StartsWithSegments("/api") && !HttpMethods.IsGet(req.Method) && !HttpMethods.IsHead(req.Method) &&
            !HttpMethods.IsOptions(req.Method) && req.Headers["X-Costapp"] != "1")
        {
            ctx.Response.StatusCode = 403;
            await ctx.Response.WriteAsJsonAsync(new { error = "Geçersiz istek" });
            return;
        }
        await next(ctx);
    });
}
