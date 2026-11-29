using System.Text.Json.Nodes;
using CostApp.Api.Infrastructure;
using CostApp.Application.Assistant;
using CostApp.Application.Audit;
using CostApp.Application.Catalog;
using CostApp.Application.Common;
using CostApp.Application.Purchasing;
using CostApp.Domain.Identity;

namespace CostApp.Api.Endpoints;

/// <summary>Yapay zeka: asistan, alerjen/besin önerisi, fatura okuma.</summary>
internal static class AiEndpoints
{
    public static void MapAiEndpoints(this RouteGroupBuilder api, IWebHostEnvironment env)
    {
        var reports = api.MapGroup("/assistant").AddEndpointFilter(async (fc, next) =>
        {
            await fc.HttpContext.Demand(Permissions.Reports, "Bu rapor için yetkiniz yok");
            return await next(fc);
        });
        reports.MapGet("/config", async (AssistantService s, CancellationToken ct) => Results.Ok(await s.ConfigAsync(ct)));
        reports.MapPost("/ask", async (HttpContext ctx, AssistantService s, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            var r = await s.AskAsync(body, ct);
            var last = body.Array("messages").LastOrDefault().Text("content") ?? "";
            await audit.WriteAsync("create", "settings", entityName: $"Asistan sorusu · {r.Tools.Count} veri sorgusu",
                changes: [Change.Of("Soru", to: last.Length > 200 ? last[..200] : last)], ct: ct);
            return Results.Ok(new { answer = r.Answer, tools = r.Tools.Select(t => new { name = t.Name, input = t.Input }), usage = new { input = r.Usage.Input, output = r.Usage.Output }, model = r.Model });
        });
        reports.MapGet("/reports", async (AssistantService s, int? limit, CancellationToken ct) => Results.Ok(await s.ReportsAsync(limit, ct)));
        reports.MapPost("/reports", async (AssistantService s, CancellationToken ct) => Results.Ok(await s.WeeklyInsightsAsync(ct))).RequirePerm(Permissions.Settings);

        api.MapPost("/ai/nutrition", async (HttpContext ctx, NutritionService s, CancellationToken ct) => Results.Ok(await s.SuggestAsync(await ctx.Request.ReadJson(), ct)))
            .RequirePerm(Permissions.Ingredients);
        api.MapPost("/invoices/extract", async (HttpContext ctx, InvoiceReader s, CancellationToken ct) => Results.Ok(await s.ExtractAsync(await ctx.Request.ReadJson(), ct)))
            .RequirePerm(Permissions.Stock);

        // yalnızca test ortamında: asistan aracını modelsiz çalıştırır (sözleşme testi)
        if (env.IsEnvironment("Testing"))
            api.MapPost("/testing/assistant-tool", async (HttpContext ctx, AssistantService s, CancellationToken ct) =>
            {
                var b = await ctx.Request.ReadJson();
                var input = b.Prop("input") is { } i ? JsonNode.Parse(i.GetRawText()) as JsonObject ?? [] : [];
                return Results.Ok(await s.RunToolAsync(b.Text("name") ?? "", input, ct));
            });
    }
}
