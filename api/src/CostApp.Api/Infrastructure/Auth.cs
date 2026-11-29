using CostApp.Application.Identity;
using CostApp.Application.Organization;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Organization;

namespace CostApp.Api.Infrastructure;

internal static class Auth
{
    public const string Cookie = "cost_sid";

    /// <summary>Çerezdeki oturumu doğrular, kullanıcıyı isteğe bağlar.</summary>
    public static IApplicationBuilder UseSessions(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        if (ctx.Request.Path.StartsWithSegments("/api") && ctx.Request.Cookies.TryGetValue(Cookie, out var token) && !string.IsNullOrEmpty(token))
        {
            var auth = ctx.RequestServices.GetRequiredService<AuthService>();
            var s = await auth.ValidateAsync(token, ctx.RequestAborted);
            if (s is not null)
            {
                ctx.Items[ContextKeys.User] = new SessionUser(s.User, token);
                if (s.Renewed) SetCookie(ctx, token, AuthService.SessionLifetime);
            }
        }
        await next(ctx);
    });

    public static void SetCookie(HttpContext ctx, string token, TimeSpan maxAge) =>
        ctx.Response.Cookies.Append(Cookie, token, new CookieOptions
        {
            HttpOnly = true, SameSite = SameSiteMode.Lax, Path = "/", MaxAge = maxAge, Secure = ctx.Request.IsHttps,
        });

    public static void ClearCookie(HttpContext ctx) => SetCookie(ctx, "", TimeSpan.Zero);

    /// <summary>
    /// Giriş zorunlu; geçici şifreyle girilmişse önce şifre değiştirilmeli; istek şubesi (X-Branch) çözülür ve
    /// yetkiler o şubedeki role göre verilir.
    /// </summary>
    public static RouteGroupBuilder RequireSession(this RouteGroupBuilder group, bool allowPasswordChange = false, bool resolveBranch = true) =>
        group.AddEndpointFilter(async (fc, next) =>
        {
            var ctx = fc.HttpContext;
            var user = ctx.SessionUser() ?? throw new UnauthorizedAccessException();
            if (!allowPasswordChange && user.Entity.MustChangePassword) throw new ForbiddenException("Önce şifrenizi değiştirmeniz gerekiyor");
            if (resolveBranch) await ResolveBranch(ctx, user);
            return await next(fc);
        });

    private static async Task ResolveBranch(HttpContext ctx, SessionUser user)
    {
        var branches = await ctx.RequestServices.GetRequiredService<BranchService>().ListAsync(ctx.RequestAborted);
        var allowed = user.Entity.IsAdmin || user.Entity.Branches.Count == 0 ? null : user.Entity.Branches;
        var want = ctx.Request.Headers["X-Branch"].ToString();
        var b = !string.IsNullOrEmpty(want) ? want
            : allowed?.FirstOrDefault(x => branches.Any(a => a.Active && a.Id == x)) ?? Branch.MainId;
        if (!branches.Any(x => x.Id == b)) b = Branch.MainId; // silinmiş/yanlış şube: ana şubeye düş
        if (allowed is not null && !allowed.Contains(b)) throw new ForbiddenException("Bu şubeye erişim yetkiniz yok");
        ctx.Items[ContextKeys.Branch] = b;
        var catalog = await ctx.RequestServices.GetRequiredService<RoleService>().CatalogAsync(ctx.RequestAborted);
        user.Role = user.Entity.EffectiveRole(b, catalog);
    }

    /// <summary>Seçili şubedeki role göre yetki.</summary>
    public static async Task<bool> Can(this HttpContext ctx, string perm)
    {
        var user = ctx.SessionUser();
        if (user is null) return false;
        var catalog = await ctx.RequestServices.GetRequiredService<RoleService>().CatalogAsync(ctx.RequestAborted);
        return catalog.Can(user.Role, perm);
    }

    public static async Task Demand(this HttpContext ctx, string perm, string message = "Bu işlem için yetkiniz yok")
    {
        if (!await ctx.Can(perm)) throw new ForbiddenException(message);
    }

    public static TBuilder RequirePerm<TBuilder>(this TBuilder b, string perm) where TBuilder : IEndpointConventionBuilder =>
        b.AddEndpointFilter(async (fc, next) => { await fc.HttpContext.Demand(perm); return await next(fc); });

    public static int? ExpectedVersion(this HttpRequest r)
    {
        var h = r.Headers.IfMatch.ToString().Trim('"');
        return int.TryParse(h, out var n) && n >= 0 ? n : null;
    }

    public static bool IsForce(this HttpRequest r) => r.Headers["X-Force"] == "1";
}
