using System.Text.Json.Nodes;

namespace CostApp.Application.Abstractions;

/// <summary>Yapay zeka (Claude) istemcisi: anahtar yoksa kapalıdır, ilgili özellikler "kapalı" yanıtı verir.</summary>
public interface IAiClient
{
    bool Enabled { get; }

    /// <summary>
    /// Yapılandırılmış yanıt: verilen JSON şemasına uyan nesne. content: Claude mesaj içeriği (metin, görsel, belge blokları).
    /// </summary>
    Task<AiStructuredResult> StructuredAsync(JsonArray content, JsonObject schema, string what, int maxTokens, CancellationToken ct);

    /// <summary>Araç kullanan sohbet turu (asistan). messages/tools Claude Messages API biçiminde.</summary>
    Task<JsonObject> MessagesAsync(JsonObject request, CancellationToken ct);
}

public sealed record AiStructuredResult(JsonObject Value, string Model, JsonObject? Usage);
