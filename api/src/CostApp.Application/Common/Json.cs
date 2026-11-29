using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace CostApp.Application.Common;

/// <summary>API ve anlık görüntülerde kullanılan JSON ayarları (Node sürümüyle aynı biçim).</summary>
public static class Json
{
    public static readonly JsonSerializerOptions Options = Configure(new JsonSerializerOptions(JsonSerializerDefaults.Web));

    public static JsonSerializerOptions Configure(JsonSerializerOptions o)
    {
        o.Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping;
        o.NumberHandling = JsonNumberHandling.AllowReadingFromString;
        o.PropertyNameCaseInsensitive = true;
        o.Converters.Add(new DecimalConverter());
        o.Converters.Add(new NullableDecimalConverter());
        o.Converters.Add(new DateOnlyConverter());
        return o;
    }

    public static JsonNode? ToNode<T>(T value) => JsonSerializer.SerializeToNode(value, Options);
    public static string Serialize<T>(T value) => JsonSerializer.Serialize(value, Options);
    public static T? Deserialize<T>(JsonElement e) => e.Deserialize<T>(Options);
    public static T? Deserialize<T>(string s) => JsonSerializer.Deserialize<T>(s, Options);

    /// <summary>JavaScript'teki JSON.stringify karşılaştırması gibi: iki değer aynı mı.</summary>
    public static bool Same(JsonNode? a, JsonNode? b) => JsonNode.DeepEquals(Normalize(a), Normalize(b));

    private static JsonNode? Normalize(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.Null ? null : n;

    /// <summary>Ondalıkları gereksiz sıfırlar olmadan yazar (1000.000000 → 1000), metinden okumaya izin verir.</summary>
    private sealed class DecimalConverter : JsonConverter<decimal>
    {
        public override decimal Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o) => r.TokenType switch
        {
            JsonTokenType.Number => r.GetDecimal(),
            JsonTokenType.String when decimal.TryParse(r.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) => d,
            JsonTokenType.String or JsonTokenType.Null => 0,
            JsonTokenType.True => 1,
            JsonTokenType.False => 0,
            _ => throw new JsonException("Sayı bekleniyor"),
        };

        public override void Write(Utf8JsonWriter w, decimal v, JsonSerializerOptions o) => w.WriteNumberValue(v / 1.000000000000000000000000000000000m);
    }

    /// <summary>Boş metin ve geçersiz değer null olur (Node: "" → null).</summary>
    private sealed class NullableDecimalConverter : JsonConverter<decimal?>
    {
        public override bool HandleNull => true;

        public override decimal? Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o) => r.TokenType switch
        {
            JsonTokenType.Number => r.GetDecimal(),
            JsonTokenType.String => decimal.TryParse(r.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : null,
            JsonTokenType.True => 1,
            JsonTokenType.False => 0,
            _ => null,
        };

        public override void Write(Utf8JsonWriter w, decimal? v, JsonSerializerOptions o)
        {
            if (v is { } d) w.WriteNumberValue(d / 1.000000000000000000000000000000000m);
            else w.WriteNullValue();
        }
    }

    /// <summary>Tarih "YYYY-AA-GG"; boş metin okunurken hata vermez.</summary>
    private sealed class DateOnlyConverter : JsonConverter<DateOnly>
    {
        public override DateOnly Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o)
        {
            var s = r.GetString();
            return s is { Length: >= 10 } && DateOnly.TryParseExact(s[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
                ? d : throw new JsonException($"Geçersiz tarih: {s}");
        }

        public override void Write(Utf8JsonWriter w, DateOnly v, JsonSerializerOptions o) => w.WriteStringValue(v.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
    }
}

/// <summary>Değişiklik kaydındaki tek satır: { f, from?, to? }.</summary>
public sealed record Change(string F, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] JsonNode? From = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] JsonNode? To = null)
{
    public static Change Of(string f, object? from = null, object? to = null) => new(f, Json.ToNode(from), Json.ToNode(to));
}
