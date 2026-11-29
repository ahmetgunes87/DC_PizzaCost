using CostApp.Application.Abstractions;
using CostApp.Domain.Identity;
using CostApp.Domain.Organization;

namespace CostApp.Api.Infrastructure;

/// <summary>Oturumdaki kullanıcı; şube çözülünce Role o şubedeki geçerli role güncellenir.</summary>
internal sealed class SessionUser(User user, string token)
{
    public User Entity { get; } = user;
    public string Token { get; } = token;
    public string Id => Entity.Id;
    public string Username => Entity.Username;
    public string DisplayName => Entity.DisplayName;
    public string BaseRole => Entity.Role;
    public string Role { get; set; } = user.Role;
}

internal static class ContextKeys
{
    public const string User = "costapp.user";
    public const string Branch = "costapp.branch";

    public static SessionUser? SessionUser(this HttpContext ctx) => ctx.Items[User] as SessionUser;
    public static SessionUser RequiredUser(this HttpContext ctx) => ctx.SessionUser() ?? throw new UnauthorizedAccessException();
}

/// <summary>İsteğin şubesi (kimlik katmanı çözer; çözülmemişse ana şube).</summary>
internal sealed class HttpCurrentBranch(IHttpContextAccessor http, BranchOverride over) : ICurrentBranch
{
    public string Id => over.Id ?? http.HttpContext?.Items[ContextKeys.Branch] as string ?? Branch.MainId;
}

internal sealed class HttpCurrentUser(IHttpContextAccessor http) : ICurrentUser
{
    private SessionUser? U => http.HttpContext?.SessionUser();
    public string? Id => U?.Id;
    public string? Username => U?.Username;
    public string? DisplayName => U?.DisplayName;
    public string? Role => U?.Role;
    public string? BaseRole => U?.BaseRole;
}
