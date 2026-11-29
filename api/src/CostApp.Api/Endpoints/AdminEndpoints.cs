using CostApp.Api.Infrastructure;
using CostApp.Application.Audit;
using CostApp.Application.Identity;
using CostApp.Application.Organization;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Identity;

namespace CostApp.Api.Endpoints;

/// <summary>Şubeler, kullanıcılar, roller, değişiklik geçmişi.</summary>
internal static class AdminEndpoints
{
    public static void MapAdminEndpoints(this RouteGroupBuilder api)
    {
        // ---- şubeler
        api.MapGet("/branches", async (HttpContext ctx, BranchService branches, CancellationToken ct) =>
        {
            var u = ctx.RequiredUser().Entity;
            var list = await branches.ListAsync(ct);
            return Results.Ok(new { current = ctx.Items[ContextKeys.Branch], branches = list.Where(b => u.CanAccessBranch(b.Id)) });
        });
        api.MapPost("/branches", async (HttpContext ctx, BranchService branches, AuditLog audit, CancellationToken ct) =>
        {
            var b = await branches.SaveAsync(null, await ctx.Request.Read<BranchService.SaveBranch>(), ct);
            await audit.WriteAsync("create", "settings", b.Id, $"Şube: {b.Name}", ct: ct);
            return Results.Ok(b);
        }).RequirePerm(Permissions.Settings);
        api.MapPut("/branches/{id}", async (string id, HttpContext ctx, BranchService branches, AuditLog audit, CancellationToken ct) =>
        {
            var b = await branches.SaveAsync(id, await ctx.Request.Read<BranchService.SaveBranch>(), ct);
            await audit.WriteAsync("update", "settings", b.Id, $"Şube: {b.Name}", ct: ct);
            return Results.Ok(b);
        }).RequirePerm(Permissions.Settings);
        api.MapDelete("/branches/{id}", async (string id, BranchService branches, AuditLog audit, CancellationToken ct) =>
        {
            await branches.DeleteAsync(id, ct);
            await audit.WriteAsync("delete", "settings", id, "Şube silindi", ct: ct);
            return Results.Ok(new { ok = true });
        }).RequirePerm(Permissions.Settings);

        // ---- kullanıcılar
        var users = api.MapGroup("/users").RequirePerm(Permissions.Users);
        users.MapGet("", async (UserService s, CancellationToken ct) => Results.Ok(await s.ListAsync(ct)));
        users.MapPost("", async (HttpContext ctx, UserService s, CancellationToken ct) =>
            Results.Ok(await s.CreateAsync(await ctx.Request.Read<UserService.CreateUser>(), ct)));
        users.MapPut("/{id}", async (string id, HttpContext ctx, UserService s, CancellationToken ct) =>
            Results.Ok(await s.UpdateAsync(id, await ctx.Request.ReadJson(), ct)));
        users.MapPost("/{id}/password", async (string id, HttpContext ctx, UserService s, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            await s.ResetPasswordAsync(id, body.TryGetProperty("password", out var p) ? p.GetString() : null, ct);
            return Results.Ok(new { ok = true });
        });

        // ---- rol tanımları (yalnızca yönetici)
        api.MapGet("/roles", async (RoleService s, CancellationToken ct) => Results.Ok(await s.ListAsync(ct)));
        var roles = api.MapGroup("/roles").AddEndpointFilter(async (fc, next) =>
            fc.HttpContext.RequiredUser().Role == Role.Admin ? await next(fc) : throw new ForbiddenException("Rolleri yalnızca yöneticiler düzenleyebilir"));
        roles.MapPost("", async (HttpContext ctx, RoleService s, CancellationToken ct) => Results.Ok(await s.SaveAsync(null, await ctx.Request.Read<RoleService.SaveRole>(), ct)));
        roles.MapPut("/{id}", async (string id, HttpContext ctx, RoleService s, CancellationToken ct) => Results.Ok(await s.SaveAsync(id, await ctx.Request.Read<RoleService.SaveRole>(), ct)));
        roles.MapDelete("/{id}", async (string id, RoleService s, CancellationToken ct) => Results.Ok(await s.DeleteAsync(id, ct)));

        // ---- değişiklik geçmişi: tamamı yetkiliye; tek kaydın geçmişi herkese açık
        api.MapGet("/audit", async (HttpContext ctx, AuditLog audit, string? entity, string? entityId, string? user, string? from, string? to, string? q, int? limit, CancellationToken ct) =>
        {
            if (!await ctx.Can(Permissions.Users) && !(entity is { Length: > 0 } && entityId is { Length: > 0 })) throw new ForbiddenException();
            return Results.Ok(await audit.ListAsync(new AuditLog.Query(entity, entityId, user, from, to, q, limit), ct));
        });
    }
}
