using System.Text.Json.Nodes;
using CostApp.Domain.Abstractions;

namespace CostApp.Application.Abstractions;

/// <summary>
/// Yapay zeka (Claude) istemcisi. Uygulama katmanı SDK'dan habersizdir; Infrastructure resmî Anthropic SDK'sıyla uygular.
/// Anahtar yoksa kapalıdır ve çağrılar 503 verir.
/// </summary>
public interface IAiClient
{
    bool Enabled { get; }

    /// <summary>Yapılandırılmış yanıt: verilen JSON şemasına uyan nesne.</summary>
    Task<AiStructuredResult> StructuredAsync(IReadOnlyList<AiContent> content, JsonObject schema, AiCallOptions options, CancellationToken ct);

    /// <summary>Araç kullanan sohbet (salt okunur araçlarla, en çok maxTurns tur).</summary>
    Task<AiChatResult> ChatAsync(string system, IReadOnlyList<AiMessage> history, IReadOnlyList<AiTool> tools, int maxTurns, CancellationToken ct);
}

public abstract record AiContent;
public sealed record AiText(string Text) : AiContent;
public sealed record AiImage(string MediaType, string Base64) : AiContent;
public sealed record AiPdf(string Base64) : AiContent;

public sealed record AiMessage(string Role, string Text);

/// <param name="What">Kullanıcıya gösterilecek özellik adı (ör. "Fatura fotoğrafı/PDF okuma").</param>
/// <param name="BadRequest">400 hatasında mesajın başı.</param>
public sealed record AiCallOptions(string What, string BadRequest = "İstek işlenemedi", string Effort = "medium", int MaxTokens = 16000);

/// <summary>Araç: ad, açıklama, giriş şeması ve çalıştırıcı (sonuç JSON; hata için { error }).</summary>
public sealed record AiTool(string Name, string Description, JsonObject Schema, Func<JsonObject, CancellationToken, Task<JsonNode?>> Run);

public sealed record AiUsage(long Input, long Output);
public sealed record AiStructuredResult(JsonObject Value, string Model, AiUsage Usage);
public sealed record AiToolCall(string Name, JsonNode? Input);
public sealed record AiChatResult(string Answer, List<AiToolCall> Tools, AiUsage Usage, string Model);

/// <summary>Yapay zeka hatası; Status HTTP durum kodudur (503 anahtar yok, 402 kredi yok, 429 yoğun, 422 reddedildi, 502 servis hatası).</summary>
public sealed class AiException(int status, string message) : DomainException(message)
{
    public int Status { get; } = status;
}
