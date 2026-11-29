using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace CostApp.Infrastructure.Persistence;

/// <summary>
/// Değer nesnelerini (reçete satırları, fiyat geçmişi, menü kategorileri …) tek sütunda JSON olarak saklar.
/// Sağlayıcıdan bağımsızdır: MySQL'de longtext, SQL Server'da nvarchar(max), PostgreSQL'de text.
/// </summary>
internal static class JsonColumn
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public static PropertyBuilder<T> HasJsonConversion<T>(this PropertyBuilder<T> property)
    {
        var converter = new ValueConverter<T, string>(
            v => JsonSerializer.Serialize(v, Options),
            v => Deserialize<T>(v));
        var comparer = new ValueComparer<T>(
            (a, b) => JsonSerializer.Serialize(a, Options) == JsonSerializer.Serialize(b, Options),
            v => v == null ? 0 : JsonSerializer.Serialize(v, Options).GetHashCode(StringComparison.Ordinal),
            v => Deserialize<T>(JsonSerializer.Serialize(v, Options)));
        property.HasConversion(converter, comparer);
        return property;
    }

    private static T Deserialize<T>(string v) => string.IsNullOrEmpty(v) ? default! : JsonSerializer.Deserialize<T>(v, Options)!;
}

internal sealed class DateOnlyConverter() : ValueConverter<DateOnly, DateTime>(
    d => d.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
    d => DateOnly.FromDateTime(d));
