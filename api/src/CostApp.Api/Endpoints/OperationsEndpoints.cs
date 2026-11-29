using System.Text.Json;
using CostApp.Api.Infrastructure;
using CostApp.Application.Audit;
using CostApp.Application.Common;
using CostApp.Application.Identity;
using CostApp.Application.Inventory;
using CostApp.Application.Organization;
using CostApp.Application.Planning;
using CostApp.Application.Purchasing;
using CostApp.Application.Sales;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Identity;
using CostApp.Domain.Purchasing;

namespace CostApp.Api.Endpoints;

/// <summary>Stok, satış girişi, POS, hazırlık, satın alma, faturalar, sayım şablonları, bütçe, şube karşılaştırması.</summary>
internal static class OperationsEndpoints
{
    private static readonly Dictionary<string, string> MoveLabel = new() { ["purchase"] = "Mal girişi", ["waste"] = "Fire", ["adjust"] = "Düzeltme", ["count"] = "Sayım" };

    /// <summary>Rapor yetkisi (kasa hariç herkes).</summary>
    private static TBuilder Reports<TBuilder>(this TBuilder b) where TBuilder : IEndpointConventionBuilder =>
        b.AddEndpointFilter(async (fc, next) => { await fc.HttpContext.Demand(Permissions.Reports, "Bu rapor için yetkiniz yok"); return await next(fc); });

    public static void MapOperationsEndpoints(this RouteGroupBuilder api)
    {
        // ---- şube karşılaştırması
        api.MapGet("/branches/compare", async (HttpContext ctx, ReportService r, string? from, string? to, CancellationToken ct) =>
        {
            var u = ctx.RequiredUser().Entity;
            return Results.Ok((await r.CompareAsync(from, to, ct)).Where(b => u.CanAccessBranch(b.BranchId)));
        }).Reports();

        // ---- stok
        api.MapGet("/stock", async (StockService s, CancellationToken ct) => Results.Ok(await s.SummaryAsync(ct)));
        api.MapGet("/stock/min", async (StockService s, CancellationToken ct) => Results.Ok(await s.MinStocksAsync(ct: ct)));
        api.MapPut("/stock/min", async (HttpContext ctx, StockService s, AuditLog audit, CancellationToken ct) =>
        {
            var b = await ctx.Request.ReadJson();
            var out_ = await s.SetMinStockAsync(b.Text("ingredientId"), b.Prop("minStock"), ct);
            await audit.WriteAsync("update", "stock", b.Text("ingredientId"), "Minimum stok", [new Change(b.Text("ingredientId") ?? "", null, b.Prop("minStock") is { } v ? System.Text.Json.Nodes.JsonNode.Parse(v.GetRawText()) : null)], ct);
            return Results.Ok(out_);
        }).RequirePerm(Permissions.Stock);
        api.MapGet("/stock/movements", async (StockService s, string? ingredientId, string? from, string? to, string? type, int? limit, CancellationToken ct) =>
            Results.Ok(await s.ListAsync(new StockService.MovementQuery(ingredientId, from, to, type, limit), ct)));
        api.MapPost("/stock/movements", async (HttpContext ctx, StockService s, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            var added = await s.AddAsync(body, ct);
            var list = body.ValueKind == JsonValueKind.Array ? body.EnumerateArray().ToList() : new List<JsonElement>();
            await audit.WriteAsync("create", "stock", entityName: $"{MoveLabel.GetValueOrDefault(list.FirstOrDefault().Text("type") ?? "", "Stok hareketi")} · {added} kalem",
                changes: [.. list.Take(50).Select(m => new Change(m.Text("ingredientId") ?? "", null, Json.ToNode(m.Number("qty"))))], ct: ct);
            return Results.Ok(new { added });
        }).RequirePerm(Permissions.Stock);
        api.MapPost("/stock/count", async (HttpContext ctx, StockService s, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            var added = await s.CountAsync(body, ct);
            await audit.WriteAsync("create", "stock", entityName: $"Sayım ({body.Text("date")}) · {added} kalemde fark", ct: ct);
            return Results.Ok(new { added });
        }).RequirePerm(Permissions.Stock);
        api.MapPost("/stock/transfer", async (HttpContext ctx, StockService s, AuditLog audit, CancellationToken ct) =>
        {
            var r = await s.TransferAsync(await ctx.Request.ReadJson(), ct);
            await audit.WriteAsync("create", "stock", r.BatchId, $"Transfer → {r.To} · {r.Items} kalem", ct: ct);
            return Results.Ok(r);
        }).RequirePerm(Permissions.Stock);
        api.MapGet("/stock/transfers", async (StockService s, int? limit, CancellationToken ct) => Results.Ok(await s.TransfersAsync(limit, ct))).RequirePerm(Permissions.Stock);
        api.MapDelete("/stock/transfers/{batch}", async (string batch, StockService s, AuditLog audit, CancellationToken ct) =>
        {
            var deleted = await s.DeleteTransferAsync(batch, ct);
            await audit.WriteAsync("delete", "stock", batch, "Transfer geri alındı", ct: ct);
            return Results.Ok(new { deleted });
        }).RequirePerm(Permissions.Stock);
        api.MapDelete("/stock/movements/{id}", async (string id, StockService s, AuditLog audit, CancellationToken ct) =>
        {
            var deleted = await s.DeleteMovementAsync(id, ct);
            await audit.WriteAsync("delete", "stock", id, deleted > 1 ? $"Stok hareketi silindi ({deleted} kalem)" : "Stok hareketi silindi", ct: ct);
            return Results.Ok(new { ok = true, deleted });
        }).RequirePerm(Permissions.Stock);
        api.MapGet("/stock/count-dates", async (StockService s, CancellationToken ct) => Results.Ok(await s.CountDatesAsync(ct))).Reports();
        api.MapGet("/stock/variance", async (StockService s, string? from, string? to, CancellationToken ct) => Results.Ok(await s.VarianceAsync(from, to, ct))).Reports();
        api.MapGet("/stock/usage", async (StockService s, CancellationToken ct) => Results.Ok(await s.UsageAsync(ct))).Reports();

        // ---- satış girişleri
        api.MapGet("/orders", async (OrderService s, string? from, string? to, int? limit, CancellationToken ct) => Results.Ok(await s.ListAsync(new OrderService.OrderQuery(from, to, limit), ct)));
        api.MapPost("/orders", async (HttpContext ctx, OrderService s, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            var r = await s.CreateAsync(body, ct);
            var items = body.Array("items").ToList();
            await audit.WriteAsync("create", "orders", r.Id, $"{body.Text("date")} · {items.Count} ürün, {Fmt(items.Sum(i => i.Number("qty") ?? 0))} adet",
                [.. items.Take(60).Select(i => new Change(i.Text("productName") ?? "", null, Json.ToNode(i.Number("qty"))))], ct);
            return Results.Ok(r);
        }).RequirePerm(Permissions.Orders);
        api.MapDelete("/orders/{id}", async (string id, OrderService s, AuditLog audit, CancellationToken ct) =>
        {
            await s.DeleteAsync(id, ct);
            await audit.WriteAsync("delete", "orders", id, "Satış girişi silindi (stok geri alındı)", ct: ct);
            return Results.Ok(new { ok = true });
        }).RequirePerm(Permissions.OrdersDelete);

        // ---- POS aktarımı
        api.MapGet("/pos/config", async (OrderService s, CancellationToken ct) => Results.Ok(await s.PosConfigAsync(ct)));
        api.MapGet("/pos/existing", async (OrderService s, string? dates, CancellationToken ct) => Results.Ok(await s.PosExistingAsync(dates, ct)));
        api.MapPut("/pos/mappings", async (HttpContext ctx, OrderService s, CancellationToken ct) => { await s.SaveMappingsAsync(await ctx.Request.ReadJson(), ct); return Results.Ok(new { ok = true }); })
            .RequirePerm(Permissions.Orders);
        api.MapDelete("/pos/mappings/{key}", async (string key, OrderService s, CancellationToken ct) => { await s.DeleteMappingAsync(key, ct); return Results.Ok(new { ok = true }); })
            .RequirePerm(Permissions.Orders);
        api.MapPut("/pos/templates/{id}", async (string id, HttpContext ctx, OrderService s, CancellationToken ct) => { await s.SaveTemplateAsync(id, await ctx.Request.ReadJson(), ct); return Results.Ok(new { ok = true }); })
            .RequirePerm(Permissions.Orders);
        api.MapDelete("/pos/templates/{id}", async (string id, OrderService s, CancellationToken ct) => { await s.DeleteTemplateAsync(id, ct); return Results.Ok(new { ok = true }); })
            .RequirePerm(Permissions.Orders);
        api.MapPost("/pos/import", async (HttpContext ctx, OrderService s, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            if (body.Array("replaceIds").Any() && !await ctx.Can(Permissions.OrdersDelete))
                throw new ForbiddenException("Aynı günün eski aktarımını silmek için satış silme yetkisi gerekiyor");
            var (created, removed) = await s.ImportPosAsync(body, ct);
            var orders = body.Array("orders").ToList();
            for (var k = 0; k < orders.Count; k++)
            {
                var o = orders[k];
                var items = o.Array("items").ToList();
                var refText = o.Text("sourceRef") is { Length: > 0 } r ? $" ({r})" : "";
                audit.Add("create", "orders", created[k].Id, $"POS aktarımı {o.Text("date")} · {items.Count} ürün, {Fmt(items.Sum(i => i.Number("qty") ?? 0))} adet{refText}",
                    [.. items.Take(60).Select(i => new Change(i.Text("productName") ?? "", null, Json.ToNode(i.Number("qty"))))]);
            }
            if (removed > 0) audit.Add("delete", "orders", entityName: $"{removed} eski POS aktarımı yenisiyle değiştirildi (stok geri alındı)");
            await audit.SaveAsync(ct);
            return Results.Ok(new { created, removed });
        }).RequirePerm(Permissions.Orders);

        // ---- satın alma siparişleri
        api.MapGet("/purchase-orders", async (PurchaseService s, string? status, int? limit, CancellationToken ct) => Results.Ok(await s.ListAsync(status, limit, ct))).Reports();
        api.MapPost("/purchase-orders", async (HttpContext ctx, PurchaseService s, AuditLog audit, CancellationToken ct) =>
        {
            var o = await s.CreateAsync(await ctx.Request.ReadJson(), ct);
            await audit.WriteAsync("create", "purchaseOrders", o.Id, $"Sipariş {o.DisplayName} · {PurchaseOrder.Label(o.Status)}",
                [.. o.Items.Take(60).Select(i => Change.Of(i.Name, to: $"{Fmt(i.Packages)} paket"))], ct);
            return Results.Ok(PurchaseService.ToDto(o));
        }).RequirePerm(Permissions.Stock);
        api.MapPut("/purchase-orders/{id}", async (string id, HttpContext ctx, PurchaseService s, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            var (_, after, beforeItems, beforeStatus) = await s.UpdateAsync(id, body, ct);
            var changes = new List<Change>();
            if (beforeStatus != after.Status) changes.Add(Change.Of("Durum", PurchaseOrder.Label(beforeStatus), PurchaseOrder.Label(after.Status)));
            if (body.Prop("items") is not null)
            {
                var b = beforeItems.GroupBy(i => i.IngredientId).ToDictionary(g => g.Key, g => g.Last());
                foreach (var i in after.Items)
                    if (!b.TryGetValue(i.IngredientId, out var x) || x.Packages != i.Packages) changes.Add(Change.Of(i.Name, x is null ? null : $"{Fmt(x.Packages)} paket", $"{Fmt(i.Packages)} paket"));
                foreach (var x in beforeItems.Where(x => after.Items.All(i => i.IngredientId != x.IngredientId))) changes.Add(Change.Of(x.Name, $"{Fmt(x.Packages)} paket"));
            }
            if (changes.Count > 0) await audit.WriteAsync("update", "purchaseOrders", after.Id, $"Sipariş {after.DisplayName}", changes, ct);
            return Results.Ok(PurchaseService.ToDto(after));
        }).RequirePerm(Permissions.Stock);
        api.MapPost("/purchase-orders/{id}/receive", async (string id, HttpContext ctx, PurchaseService s, AuditLog audit, CancellationToken ct) =>
        {
            var (o, movements) = await s.ReceiveAsync(id, await ctx.Request.ReadJson(), ct);
            await audit.WriteAsync("update", "purchaseOrders", o.Id, $"Sipariş {o.DisplayName} teslim alındı",
                [.. o.Items.Select(i => Change.Of(i.Name, i.Packages * i.PackageSize, i.ReceivedQty))], ct);
            return Results.Ok(new { order = PurchaseService.ToDto(o), movements });
        }).RequirePerm(Permissions.Stock);
        api.MapDelete("/purchase-orders/{id}", async (string id, PurchaseService s, AuditLog audit, CancellationToken ct) =>
        {
            await s.DeleteAsync(id, ct);
            await audit.WriteAsync("delete", "purchaseOrders", id, "Sipariş silindi", ct: ct);
            return Results.Ok(new { ok = true });
        }).RequirePerm(Permissions.Stock);

        // ---- sayım şablonları
        api.MapGet("/count-templates", async (CountTemplateService s, CancellationToken ct) => Results.Ok(await s.ListAsync(ct))).Reports();
        api.MapPost("/count-templates", async (HttpContext ctx, CountTemplateService s, CancellationToken ct) => Results.Ok(await s.SaveAsync(null, await ctx.Request.ReadJson(), ct)))
            .RequirePerm(Permissions.Stock);
        api.MapPut("/count-templates/{id}", async (string id, HttpContext ctx, CountTemplateService s, CancellationToken ct) => Results.Ok(await s.SaveAsync(id, await ctx.Request.ReadJson(), ct)))
            .RequirePerm(Permissions.Stock);
        api.MapDelete("/count-templates/{id}", async (string id, CountTemplateService s, CancellationToken ct) => { await s.DeleteAsync(id, ct); return Results.Ok(new { ok = true }); })
            .RequirePerm(Permissions.Stock);

        // ---- bütçe
        api.MapGet("/budget", async (BudgetService s, string? year, CancellationToken ct) => Results.Ok(await s.ListAsync(year, ct))).Reports();
        api.MapGet("/budget/progress", async (BudgetService s, string? month, CancellationToken ct) => Results.Ok(await s.ProgressAsync(month, ct))).Reports();
        api.MapPut("/budget", async (HttpContext ctx, BudgetService s, AuditLog audit, CancellationToken ct) =>
        {
            var b = await s.SaveAsync(await ctx.Request.ReadJson(), ct);
            await audit.WriteAsync("update", "settings", entityName: $"Bütçe {b.Month}",
                changes: [Change.Of("Ciro hedefi", to: b.Revenue), Change.Of("Food cost hedefi %", to: b.FoodCostPct), Change.Of("Satın alma bütçesi", to: b.Purchases)], ct: ct);
            return Results.Ok(new { month = b.Month, revenue = b.Revenue, foodCostPct = b.FoodCostPct, purchases = b.Purchases });
        }).RequirePerm(Permissions.Settings);

        // ---- hazırlık ve ara reçete stoğu
        api.MapGet("/prep/forecast", async (PrepService s, string? date, int? weeks, CancellationToken ct) => Results.Ok(await s.ForecastAsync(date, weeks, ct))).Reports();
        api.MapGet("/prep/stock", async (PrepService s, CancellationToken ct) => Results.Ok(await s.StockAsync(ct))).Reports();
        api.MapGet("/prep/moves", async (PrepService s, string? subRecipeId, string? from, string? to, int? limit, CancellationToken ct) =>
            Results.Ok(await s.MovesAsync(subRecipeId, from, to, limit, ct))).Reports();
        api.MapPost("/prep/production", async (HttpContext ctx, PrepService s, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            var r = await s.ProductionAsync(body, ct);
            await audit.WriteAsync("create", "stock", entityName: $"Ara reçete üretimi ({body.Text("date")}) · {r.Produced} kalem", ct: ct);
            return Results.Ok(r);
        }).RequirePerm(Permissions.Stock);
        api.MapPost("/prep/count", async (HttpContext ctx, PrepService s, CancellationToken ct) => Results.Ok(new { added = await s.CountAsync(await ctx.Request.ReadJson(), ct) }))
            .RequirePerm(Permissions.Stock);
        api.MapPost("/prep/waste", async (HttpContext ctx, PrepService s, CancellationToken ct) => Results.Ok(new { added = await s.WasteAsync(await ctx.Request.ReadJson(), ct) }))
            .RequirePerm(Permissions.Stock);
        api.MapDelete("/prep/moves/{id}", async (string id, PrepService s, AuditLog audit, CancellationToken ct) =>
        {
            var deleted = await s.DeleteMoveAsync(id, ct);
            await audit.WriteAsync("delete", "stock", id, $"Ara reçete hareketi silindi ({deleted} kayıt)", ct: ct);
            return Results.Ok(new { deleted });
        }).RequirePerm(Permissions.Stock);

        // ---- faturalar
        api.MapGet("/invoices/config", async (InvoiceService s, CostApp.Application.Abstractions.IAiClient ai, CancellationToken ct) =>
            Results.Ok(new { ai = ai.Enabled, mappings = await s.MappingsAsync(ct), pdfTemplates = await s.PdfTemplatesAsync(ct) })).Reports();
        api.MapGet("/ai/status", (CostApp.Application.Abstractions.IAiClient ai) => Results.Ok(new { enabled = ai.Enabled }));
        api.MapPut("/invoices/pdf-templates", async (HttpContext ctx, InvoiceService s, CancellationToken ct) => Results.Ok(await s.SavePdfTemplateAsync(await ctx.Request.ReadJson(), ct)))
            .RequirePerm(Permissions.Stock);
        api.MapDelete("/invoices/pdf-templates/{key}", async (string key, InvoiceService s, CancellationToken ct) => { await s.DeletePdfTemplateAsync(key, ct); return Results.Ok(new { ok = true }); })
            .RequirePerm(Permissions.Stock);
        api.MapGet("/invoices", async (InvoiceService s, int? limit, CancellationToken ct) => Results.Ok(await s.ListAsync(limit, ct))).Reports();
        api.MapGet("/invoices/find", async (InvoiceService s, string? no, string? supplier, CancellationToken ct) => Results.Ok(await s.FindAsync(no, supplier, ct))).Reports();
        api.MapGet("/invoices/{id}/file", async (string id, HttpContext ctx, InvoiceService s, CancellationToken ct) =>
        {
            var f = await s.FileAsync(id, ct);
            // yalnızca PDF ve görseller tarayıcıda açılır; XML düz metin, diğerleri indirilir (yüklenen HTML/SVG çalışamaz)
            var mime = f.MimeType ?? "";
            var inline = new[] { "application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif" }.Contains(mime);
            var type = inline ? mime : mime.Contains("xml", StringComparison.Ordinal) ? "text/plain; charset=utf-8" : "application/octet-stream";
            ctx.Response.Headers.ContentDisposition = $"{(inline || type.StartsWith("text/", StringComparison.Ordinal) ? "inline" : "attachment")}; filename*=UTF-8''{Uri.EscapeDataString(f.FileName ?? "fatura")}";
            return Results.Bytes(f.FileData!, type);
        }).Reports();
        api.MapPost("/invoices", async (HttpContext ctx, InvoiceService s, AuditLog audit, CancellationToken ct) =>
        {
            var b = await ctx.Request.ReadJson();
            var r = await s.SaveAsync(b, ct);
            var supplier = b.Text("supplierName") is { Length: > 0 } sn ? $" · {sn}" : "";
            await audit.WriteAsync("create", "invoices", r.Id, $"Fatura {b.Text("invoiceNo") ?? ""}{supplier} ({r.Movements} kalem stoğa girdi)".Trim(),
                [.. b.Array("lines").Where(l => !string.IsNullOrEmpty(l.Text("ingredientId"))).Take(60)
                    .Select(l => Change.Of(l.Text("name") ?? "", to: $"{l.Text("quantity") ?? ""} {l.Text("unit") ?? ""}".Trim()))], ct);
            return Results.Ok(r);
        }).RequirePerm(Permissions.Stock);
        api.MapDelete("/invoices/{id}", async (string id, InvoiceService s, AuditLog audit, CancellationToken ct) =>
        {
            var movements = await s.DeleteAsync(id, ct);
            await audit.WriteAsync("delete", "invoices", id, $"Fatura silindi ({movements} stok girişi geri alındı)", ct: ct);
            return Results.Ok(new { movements });
        }).RequirePerm(Permissions.Stock);
    }

    private static string Fmt(decimal d) => (d / 1.000000000000000000000000000000000m).ToString(System.Globalization.CultureInfo.InvariantCulture);
}
