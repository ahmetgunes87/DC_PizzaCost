using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace CostApp.Api.Endpoints;

/// <summary>
/// Tarayıcıda üretilen dosyayı (Excel şablonu, dışa aktarım, yedek) normal bir indirme bağlantısıyla vermek için kısa ömürlü depo.
/// iOS'ta (özellikle ana ekrana eklenmiş uygulamada) blob bağlantısıyla indirme "WebKitBlobResource" hatası verir;
/// sunucudan Content-Disposition: attachment ile gelen dosya ise sorunsuz indirilir.
/// </summary>
public static class DownloadEndpoints
{
    private sealed record Item(byte[] Data, string Name, string Mime, DateTime Expires);

    private static readonly ConcurrentDictionary<string, Item> Items = new();
    private static readonly TimeSpan Life = TimeSpan.FromMinutes(5);
    private const int MaxBytes = 25 * 1024 * 1024;
    private const int MaxItems = 200;

    public static void MapDownloadEndpoints(this RouteGroupBuilder api)
    {
        api.MapPost("/downloads", async (HttpContext ctx, string? name, CancellationToken ct) =>
        {
            Sweep();
            if (Items.Count >= MaxItems) return Results.Json(new { error = "Çok fazla bekleyen indirme var, biraz sonra tekrar deneyin" }, statusCode: 429);
            if (ctx.Request.ContentLength is > MaxBytes) return Results.Json(new { error = "Dosya çok büyük" }, statusCode: 413);
            using var ms = new MemoryStream();
            await ctx.Request.Body.CopyToAsync(ms, ct);
            if (ms.Length == 0 || ms.Length > MaxBytes) return Results.Json(new { error = "Dosya boş veya çok büyük" }, statusCode: 400);
            var file = SafeName(name);
            var mime = ctx.Request.ContentType is { Length: > 0 and < 150 } ct2 && !ct2.Contains("html", StringComparison.OrdinalIgnoreCase) && !ct2.Contains("svg", StringComparison.OrdinalIgnoreCase)
                ? ct2 : "application/octet-stream";
            var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
            Items[id] = new Item(ms.ToArray(), file, mime, DateTime.UtcNow + Life);
            return Results.Ok(new { url = $"/api/downloads/{id}" });
        });

        api.MapGet("/downloads/{id}", (string id, HttpContext ctx) =>
        {
            Sweep();
            if (!Items.TryGetValue(id, out var it)) return Results.Json(new { error = "İndirme bağlantısının süresi doldu; dosyayı yeniden oluşturun" }, statusCode: 404);
            ctx.Response.Headers.ContentDisposition = $"attachment; filename*=UTF-8''{Uri.EscapeDataString(it.Name)}";
            ctx.Response.Headers.CacheControl = "no-store";
            ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
            return Results.Bytes(it.Data, it.Mime);
        });
    }

    private static void Sweep()
    {
        var now = DateTime.UtcNow;
        foreach (var kv in Items) if (kv.Value.Expires < now) Items.TryRemove(kv.Key, out _);
    }

    private static string SafeName(string? name)
    {
        var n = string.IsNullOrWhiteSpace(name) ? "dosya" : name.Trim();
        n = new string(n.Where(c => !char.IsControl(c) && c is not ('/' or '\\' or '"')).ToArray());
        return n.Length > 150 ? n[..150] : n.Length == 0 ? "dosya" : n;
    }
}
