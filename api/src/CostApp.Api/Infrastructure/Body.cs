using System.Text.Json;
using CostApp.Application.Common;

namespace CostApp.Api.Infrastructure;

internal static class Body
{
    /// <summary>İstek gövdesi (yoksa boş nesne).</summary>
    public static async Task<JsonElement> ReadJson(this HttpRequest r)
    {
        if (r.ContentLength is 0) return Empty();
        using var doc = await JsonDocument.ParseAsync(r.Body, cancellationToken: r.HttpContext.RequestAborted).ConfigureAwait(false);
        return doc.RootElement.Clone();
    }

    public static async Task<T> Read<T>(this HttpRequest r) where T : class
    {
        var e = await r.ReadJson();
        return (e.ValueKind == JsonValueKind.Object ? Json.Deserialize<T>(e) : null) ?? Json.Deserialize<T>(Empty())!;
    }

    private static JsonElement Empty()
    {
        using var d = JsonDocument.Parse("{}");
        return d.RootElement.Clone();
    }
}
