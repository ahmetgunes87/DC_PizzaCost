using CostApp.Api.Infrastructure;
using CostApp.Application.Audit;
using CostApp.Application.Identity;

namespace CostApp.Api.Endpoints;

internal static class AuthEndpoints
{
    private sealed record SetupBody(string? Code, string? Username, string? DisplayName, string? Password);
    private sealed record LoginBody(string? Username, string? Password);
    private sealed record PasswordBody(string? Current, string? Password);

    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/auth");

        g.MapGet("/status", async (HttpContext ctx, AuthService auth, RoleService roles, CancellationToken ct) =>
        {
            var u = ctx.SessionUser();
            return Results.Ok(new { setupRequired = auth.SetupRequired, user = u is null ? null : UserDto.From(u.Entity), roles = u is null ? [] : await roles.ListAsync(ct) });
        });

        g.MapPost("/setup", async (HttpContext ctx, AuthService auth, CancellationToken ct) =>
        {
            var b = await ctx.Request.Read<SetupBody>();
            var r = await auth.SetupAsync(b.Code, new UserService.CreateUser(b.Username, b.DisplayName, null, b.Password), ctx.Request.Headers.UserAgent, ct);
            Auth.SetCookie(ctx, r.Token, AuthService.SessionLifetime);
            return Results.Ok(new { user = r.User, roles = r.Roles });
        });

        g.MapPost("/login", async (HttpContext ctx, AuthService auth, CancellationToken ct) =>
        {
            var b = await ctx.Request.Read<LoginBody>();
            var r = await auth.LoginAsync(b.Username, b.Password, ctx.Connection.RemoteIpAddress?.ToString(), ctx.Request.Headers.UserAgent, ct);
            Auth.SetCookie(ctx, r.Token, AuthService.SessionLifetime);
            return Results.Ok(new { user = r.User, roles = r.Roles });
        });

        g.MapPost("/logout", async (HttpContext ctx, AuthService auth, AuditLog audit, CancellationToken ct) =>
        {
            ctx.Request.Cookies.TryGetValue(Auth.Cookie, out var token);
            await auth.LogoutAsync(token, ct);
            Auth.ClearCookie(ctx);
            if (ctx.SessionUser() is { } u) await audit.WriteAsync("logout", "users", u.Id, u.Username, ct: ct);
            return Results.Ok(new { ok = true });
        });

        app.MapGroup("/api/auth").RequireSession(allowPasswordChange: true, resolveBranch: false)
            .MapPost("/change-password", async (HttpContext ctx, AuthService auth, CancellationToken ct) =>
            {
                var b = await ctx.Request.Read<PasswordBody>();
                var u = ctx.RequiredUser();
                await auth.ChangePasswordAsync(u.Entity, b.Current, b.Password, u.Token, ct);
                return Results.Ok(new { ok = true });
            });
    }
}
