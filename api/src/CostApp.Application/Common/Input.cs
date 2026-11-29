using System.Globalization;
using System.Text.Json;
using CostApp.Domain.Abstractions;

namespace CostApp.Application.Common;

/// <summary>İstek gövdesinden güvenli okuma (Node'daki Number(), String().slice() davranışı).</summary>
public static class Input
{
    public static DateOnly Date(string? s) =>
        s is { Length: 10 } && DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
            ? d : throw new DomainException($"Geçersiz tarih: {s ?? "undefined"}");

    public static DateOnly? OptDate(string? s) => string.IsNullOrEmpty(s) ? null : Date(s);

    public static string Iso(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    public static string? Iso(DateOnly? d) => d is null ? null : Iso(d.Value);
    public static string Iso(DateTime d) => d.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
    public static string? Iso(DateTime? d) => d is null ? null : Iso(d.Value);

    public static string? Str(string? v, int max) => string.IsNullOrEmpty(v) ? null : v.Length > max ? v[..max] : v;

    public static JsonElement? Prop(this JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind != JsonValueKind.Undefined ? v : null;

    public static string? Text(this JsonElement e, string name) => e.Prop(name) switch
    {
        { ValueKind: JsonValueKind.String } v => v.GetString(),
        { ValueKind: JsonValueKind.Number } v => v.GetRawText(),
        _ => null,
    };

    /// <summary>Sayı (metin sayılar dahil); yoksa ya da geçersizse null.</summary>
    public static decimal? Number(this JsonElement e, string name) => e.Prop(name) switch
    {
        { ValueKind: JsonValueKind.Number } v => v.GetDecimal(),
        { ValueKind: JsonValueKind.String } v when decimal.TryParse(v.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) => d,
        _ => null,
    };

    public static bool Flag(this JsonElement e, string name) => e.Prop(name) is { ValueKind: JsonValueKind.True };

    public static IEnumerable<JsonElement> Array(this JsonElement e, string? name = null)
    {
        var a = name is null ? e : e.Prop(name);
        return a is { ValueKind: JsonValueKind.Array } arr ? arr.EnumerateArray() : [];
    }

    public static int Limit(int? v, int fallback, int max) => Math.Clamp(v is > 0 ? v.Value : fallback, 1, max);
}
