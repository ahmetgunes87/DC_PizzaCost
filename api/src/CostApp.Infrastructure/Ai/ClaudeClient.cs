using System.Text.Json;
using System.Text.Json.Nodes;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Beta;
using Anthropic.Models.Beta.Messages;
using CostApp.Application.Abstractions;
using Microsoft.Extensions.Configuration;

namespace CostApp.Infrastructure.Ai;

/// <summary>
/// Claude istemcisi (resmî Anthropic SDK). Anahtar yalnızca ANTHROPIC_API_KEY / Ai:ApiKey ayarından alınır; yoksa kapalı.
/// Sunucu tarafı yedek model açıktır: güvenlik sınıflandırıcısı bir isteği reddederse aynı çağrıda uygun modelle yeniden çalışır.
/// </summary>
internal sealed class ClaudeClient(IConfiguration config) : IAiClient
{
    public const string DefaultModel = "claude-opus-5-5";
    private const string FallbackBeta = "server-side-fallback-2026-07-01";

    private string? Key => config["Ai:ApiKey"] is { Length: > 0 } k ? k : config["ANTHROPIC_API_KEY"];
    public bool Enabled => !string.IsNullOrWhiteSpace(Key);
    private string Model => config["Ai:Model"] is { Length: > 0 } m ? m : DefaultModel;

    private AnthropicClient Client(string what)
    {
        if (!Enabled) throw new AiException(503, $"{what} için yapay zeka anahtarı tanımlı değil (.env içinde ANTHROPIC_API_KEY).");
        return new AnthropicClient { ApiKey = Key, Timeout = TimeSpan.FromMinutes(3), MaxRetries = 2 };
    }

    public async Task<AiStructuredResult> StructuredAsync(IReadOnlyList<AiContent> content, JsonObject schema, AiCallOptions o, CancellationToken ct)
    {
        var client = Client(o.What);
        BetaMessage res;
        try
        {
            res = await client.Beta.Messages.Create(new MessageCreateParams
            {
                Model = Model,
                MaxTokens = o.MaxTokens,
                Betas = [FallbackBeta],
                Fallbacks = new Default(),
                OutputConfig = new BetaOutputConfig
                {
                    Effort = ToEffort(o.Effort),
                    Format = new BetaJsonOutputFormat { Schema = ToSchema(schema) },
                },
                Messages = [new BetaUserMessageParam { Content = Blocks(content) }],
            }, cancellationToken: ct);
        }
        catch (AnthropicApiException e) { throw Map(e, o.BadRequest); }
        if (res.StopReason == "refusal") throw new AiException(422, "Yapay zeka bu isteği işlemedi");
        if (res.StopReason == "max_tokens") throw new AiException(422, "Yanıt çok uzun; daha küçük parçalar halinde deneyin");
        var text = string.Concat(res.Content.Select(b => b.Value).OfType<BetaTextBlock>().Select(t => t.Text));
        try
        {
            return new AiStructuredResult(JsonNode.Parse(text) as JsonObject ?? throw new JsonException(), res.Model.ToString(),
                new AiUsage(res.Usage.InputTokens, res.Usage.OutputTokens));
        }
        catch (JsonException) { throw new AiException(502, "Yapay zeka yanıtı çözülemedi"); }
    }

    public async Task<AiChatResult> ChatAsync(string system, IReadOnlyList<AiMessage> history, IReadOnlyList<AiTool> tools, int maxTurns, CancellationToken ct)
    {
        var client = Client("Asistan");
        var byName = tools.ToDictionary(t => t.Name);
        List<BetaMessageParam> msgs = [.. history.Select(m => m.Role == "assistant"
            ? (BetaMessageParam)new BetaAssistantMessageParam { Content = m.Text }
            : new BetaUserMessageParam { Content = m.Text })];
        List<BetaToolUnion> toolDefs = [.. tools.Select(t => (BetaToolUnion)new BetaTool
        {
            Name = t.Name, Description = t.Description, InputSchema = ToInputSchema(t.Schema),
        })];
        var used = new List<AiToolCall>();
        long input = 0, output = 0;
        BetaMessage? res = null;
        for (var turn = 0; turn < maxTurns; turn++)
        {
            try
            {
                res = await client.Beta.Messages.Create(new MessageCreateParams
                {
                    Model = Model,
                    MaxTokens = 8000,
                    Betas = [FallbackBeta],
                    Fallbacks = new Default(),
                    Thinking = new BetaThinkingConfigAdaptive(),
                    OutputConfig = new BetaOutputConfig { Effort = Effort.Medium },
                    System = system,
                    Tools = toolDefs,
                    Messages = msgs,
                }, cancellationToken: ct);
            }
            catch (AnthropicApiException e) { throw Map(e, "Soru işlenemedi"); }
            input += res.Usage.InputTokens;
            output += res.Usage.OutputTokens;
            if (res.StopReason == "pause_turn") { msgs.Add(new BetaAssistantMessageParam { Content = Echo(res) }); continue; }
            if (res.StopReason != "tool_use") break;
            msgs.Add(new BetaAssistantMessageParam { Content = Echo(res) });
            List<BetaContentBlockParam> results = [];
            foreach (var block in res.Content)
            {
                if (!block.TryPickToolUse(out var tu)) continue;
                var args = JsonSerializer.SerializeToNode(tu.Input) as JsonObject ?? new JsonObject();
                JsonNode? result;
                try { result = byName.TryGetValue(tu.Name, out var t) ? await t.Run(args, ct) : new JsonObject { ["error"] = $"Bilinmeyen araç: {tu.Name}" }; }
                catch (Exception e) when (e is not OperationCanceledException) { result = new JsonObject { ["error"] = e.Message }; }
                used.Add(new AiToolCall(tu.Name, args));
                var json = result?.ToJsonString() ?? "null";
                results.Add(new BetaToolResultBlockParam
                {
                    ToolUseID = tu.ID,
                    Content = json.Length > 60000 ? json[..60000] : json,
                    IsError = result is JsonObject r && r.ContainsKey("error") ? true : null,
                });
            }
            msgs.Add(new BetaUserMessageParam { Content = results });
        }
        if (res?.StopReason == "refusal") throw new AiException(422, "Asistan bu soruyu yanıtlamadı");
        var answer = string.Join("\n", (res?.Content ?? []).Select(b => b.Value).OfType<BetaTextBlock>().Select(t => t.Text)).Trim();
        if (answer.Length == 0) throw new AiException(502, res?.StopReason == "tool_use" ? "Soru çok kapsamlı; daha dar bir soru deneyin" : "Asistan yanıt üretemedi");
        return new AiChatResult(answer, used, new AiUsage(input, output), res!.Model.ToString());
    }

    /// <summary>Asistan yanıtını sonraki tura aynen geri gönderir (düşünme blokları imzasıyla korunur).</summary>
    private static List<BetaContentBlockParam> Echo(BetaMessage res)
    {
        List<BetaContentBlockParam> list = [];
        foreach (var b in res.Content)
        {
            if (b.TryPickText(out var t)) list.Add(new BetaTextBlockParam { Text = t.Text });
            else if (b.TryPickThinking(out var th)) list.Add(new BetaThinkingBlockParam { Thinking = th.Thinking, Signature = th.Signature });
            else if (b.TryPickRedactedThinking(out var rt)) list.Add(new BetaRedactedThinkingBlockParam { Data = rt.Data });
            else if (b.TryPickToolUse(out var tu)) list.Add(new BetaToolUseBlockParam { ID = tu.ID, Name = tu.Name, Input = tu.Input });
        }
        return list;
    }

    private static List<BetaContentBlockParam> Blocks(IReadOnlyList<AiContent> content)
    {
        List<BetaContentBlockParam> list = [];
        foreach (var c in content)
        {
            switch (c)
            {
                case AiPdf p: list.Add(new BetaRequestDocumentBlock { Source = new BetaBase64PdfSource { Data = p.Base64 } }); break;
                case AiImage i: list.Add(new BetaImageBlockParam { Source = new BetaBase64ImageSource { Data = i.Base64, MediaType = i.MediaType } }); break;
                case AiText t: list.Add(new BetaTextBlockParam { Text = t.Text }); break;
            }
        }
        return list;
    }

    private static Dictionary<string, JsonElement> ToSchema(JsonObject schema) =>
        schema.ToDictionary(p => p.Key, p => JsonSerializer.SerializeToElement(p.Value));

    private static InputSchema ToInputSchema(JsonObject schema) => new()
    {
        Properties = (schema["properties"] as JsonObject ?? []).ToDictionary(p => p.Key, p => JsonSerializer.SerializeToElement(p.Value)),
        Required = [.. (schema["required"] as JsonArray ?? []).Select(x => x!.ToString())],
    };

    private static Effort ToEffort(string e) => e switch { "low" => Effort.Low, "high" => Effort.High, "max" => Effort.Max, _ => Effort.Medium };

    /// <summary>SDK hatalarını kullanıcıya gösterilecek Türkçe hatalara çevirir.</summary>
    private static AiException Map(AnthropicApiException e, string badRequest) => e switch
    {
        AnthropicUnauthorizedException or AnthropicForbiddenException => new AiException(503, "Yapay zeka anahtarı geçersiz veya yetkisiz (ANTHROPIC_API_KEY)"),
        AnthropicRateLimitException => new AiException(429, "Yapay zeka şu an yoğun; birkaç saniye sonra tekrar deneyin"),
        AnthropicBadRequestException b when b.Message.Contains("credit balance", StringComparison.OrdinalIgnoreCase) =>
            new AiException(402, "Yapay zeka hesabında kredi yok. console.anthropic.com → Plans & Billing bölümünden kredi yükleyin; yüklenince hemen çalışır."),
        AnthropicBadRequestException b => new AiException(400, $"{badRequest}: {b.Message}"),
        _ => new AiException(502, $"Yapay zeka hatası: {e.Message}"),
    };
}
