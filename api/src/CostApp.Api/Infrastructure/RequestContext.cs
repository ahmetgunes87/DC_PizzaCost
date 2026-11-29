using CostApp.Application.Abstractions;
using CostApp.Domain.Organization;

namespace CostApp.Api.Infrastructure;

/// <summary>İsteğin şubesi: X-Branch başlığı (yetki kontrolü kimlik katmanında yapılır).</summary>
internal sealed class HttpCurrentBranch(IHttpContextAccessor http) : ICurrentBranch
{
    public string Id
    {
        get
        {
            var ctx = http.HttpContext;
            if (ctx?.Items[Key] is string resolved) return resolved;
            var h = ctx?.Request.Headers["X-Branch"].ToString();
            return string.IsNullOrWhiteSpace(h) ? Branch.MainId : h.Trim()[..Math.Min(64, h.Trim().Length)];
        }
    }

    /// <summary>Kimlik katmanı erişilemeyen şubeyi düzeltince buraya yazar.</summary>
    public const string Key = "costapp.branch";
}

internal sealed class HttpCurrentUser(IHttpContextAccessor http) : ICurrentUser
{
    public const string Key = "costapp.user";
    private SessionUser? User => http.HttpContext?.Items[Key] as SessionUser;
    public string? Id => User?.Id;
    public string? DisplayName => User?.DisplayName;
    public string? Role => User?.Role;
}

/// <summary>Oturumdaki kullanıcı (kimlik katmanı doldurur).</summary>
internal sealed record SessionUser(string Id, string Username, string DisplayName, string Role, string BaseRole);
