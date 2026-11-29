using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Domain.Abstractions;
using Microsoft.Extensions.Configuration;

namespace CostApp.Infrastructure.Ai;

/// <summary>Claude Messages API istemcisi (anahtar: ANTHROPIC_API_KEY veya Ai:ApiKey).</summary>
internal sealed class ClaudeClient(HttpClient http, IConfiguration config) : IAiClient
{
    public const string DefaultModel = "claude-sonnet-5-5";

    private string? Key => config["Ai:ApiKey"] is { Length: > 0 } k ? k : config["ANTHROPIC_API_KEY"];
    public bool Enabled => !string.IsNullOrWhiteSpace(Key);
    private string Model => config["Ai:Model"] is { Length: > 0 } m ? m : DefaultModel;

    public async Task<AiStructuredResult> StructuredAsync(JsonArray content, JsonObject schema, string what, int maxTokens, CancellationToken ct)
    {
        var tool = new JsonObject { ["name"] = "sonuc", ["description"] = "Sonucu bu biçimde döndür", ["input_schema"] = schema };
        var req = new JsonObject
        {
            ["model"] = Model, ["max_tokens"] = maxTokens,
            ["tools"] = new JsonArray(tool), ["tool_choice"] = new JsonObject { ["type"] = "tool", ["name"] = "sonuc" },
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = content }),
        };
        var res = await MessagesAsync(req, ct);
        var block = (res["content"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(b => b["type"]?.GetValue<string>() == "tool_use");
        if (block?["input"] is not JsonObject value) throw new DomainException($"{what}: yapay zeka yanıtı okunamadı");
        return new AiStructuredResult((JsonObject)value.DeepClone(), res["model"]?.GetValue<string>() ?? Model, res["usage"]?.DeepClone() as JsonObject);
    }

    public async Task<JsonObject> MessagesAsync(JsonObject request, CancellationToken ct)
    {
        if (!Enabled) throw new DomainException("Yapay zeka anahtarı tanımlı değil (ANTHROPIC_API_KEY).");
        request["model"] ??= Model;
        using var msg = new HttpRequestMessage(HttpMethod.Post, "https://api.anthropic.com/v1/messages") { Content = JsonContent.Create(request) };
        msg.Headers.Add("x-api-key", Key);
        msg.Headers.Add("anthropic-version", "2023-06-01");
        using var res = await http.SendAsync(msg, ct);
        var body = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
        {
            var err = TryParse(body)?["error"]?["message"]?.GetValue<string>() ?? body;
            if (err.Contains("credit", StringComparison.OrdinalIgnoreCase)) throw new DomainException("Yapay zeka hesabında kredi yok (console.anthropic.com → Plans & Billing).");
            throw new DomainException($"Yapay zeka hatası: {err}");
        }
        return TryParse(body) as JsonObject ?? throw new DomainException("Yapay zeka yanıtı okunamadı");
    }

    private static JsonNode? TryParse(string s) { try { return JsonNode.Parse(s); } catch (JsonException) { return null; } }
}
