using CostApp.Api.Infrastructure;
using CostApp.Application.Audit;
using CostApp.Application.Catalog;
using CostApp.Application.Common;
using CostApp.Application.Data;
using CostApp.Application.Identity;
using CostApp.Application.Organization;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Identity;

namespace CostApp.Api.Endpoints;

/// <summary>Katalog verisi, sürüm kontrollü kayıtlar, yedek, görseller, kişisel tercihler.</summary>
internal static class DataEndpoints
{
    public static void MapDataEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/data", async (AppDataService data, CancellationToken ct) => Results.Ok(await data.LoadAsync(ct)));

        // tekil belgeler
        foreach (var (path, key) in new[] { ("/settings", "settings"), ("/sales", "sales"), ("/import-issues", "importIssues") })
        {
            api.MapPut(path, async (HttpContext ctx, VersionedWriter w, CancellationToken ct) =>
            {
                await ctx.Demand(Permissions.Settings);
                var v = await w.PutAsync(key, "_", await ctx.Request.ReadJson(), 0, ctx.Request.ExpectedVersion(), ctx.Request.IsForce(), ct);
                return Results.Ok(new { ok = true, version = v });
            });
        }

        // ---- yedek
        api.MapGet("/backup", async (AppDataService data, AuditLog audit, CancellationToken ct) =>
        {
            await audit.WriteAsync("export", "data", entityName: "JSON yedeği indirildi", ct: ct);
            return Results.Ok(await data.BackupAsync(ct));
        }).RequirePerm(Permissions.Data);
        api.MapPost("/import", async (HttpContext ctx, AppDataService data, AuditLog audit, CancellationToken ct) =>
        {
            var body = await ctx.Request.ReadJson();
            await data.ReplaceAllAsync(body, ct);
            int Count(string k) => body.TryGetProperty(k, out var a) && a.ValueKind == System.Text.Json.JsonValueKind.Array ? a.GetArrayLength() : 0;
            await audit.WriteAsync("import", "data", entityName: "Yedekten geri yüklendi", changes: [Change.Of("Ürün", to: Count("products")), Change.Of("Hammadde", to: Count("ingredients"))], ct: ct);
            return Results.Ok(await data.LoadAsync(ct));
        }).RequirePerm(Permissions.Data);
        api.MapPost("/reset", async (AppDataService data, ISeedSource seed, AuditLog audit, CancellationToken ct) =>
        {
            using var doc = seed.Read();
            await data.ReplaceAllAsync(doc.RootElement, ct);
            await audit.WriteAsync("reset", "data", entityName: "Excel başlangıç verisine sıfırlandı", ct: ct);
            return Results.Ok(await data.LoadAsync(ct));
        }).RequirePerm(Permissions.Data);

        // ---- kişisel arayüz tercihleri
        api.MapGet("/me/ui", async (UserService s, CancellationToken ct) => Results.Ok(await s.GetUiPrefsAsync(ct)));
        api.MapPut("/me/ui", async (HttpContext ctx, UserService s, CancellationToken ct) => Results.Ok(await s.SetUiPrefsAsync(await ctx.Request.ReadJson(), ct)));

        // ---- görseller
        api.MapPost("/images", async (HttpContext ctx, ImageService s, CancellationToken ct) =>
            Results.Ok(await s.SaveAsync(await ctx.Request.Read<ImageService.Upload>(), ct))).RequirePerm(Permissions.Recipes);
        api.MapGet("/images/{id}", async (string id, HttpContext ctx, ImageService s, CancellationToken ct) =>
        {
            var img = await s.GetAsync(id, ct);
            ctx.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
            ctx.Response.Headers.ContentSecurityPolicy = "default-src 'none'";
            return Results.Bytes(img.Data, ImageService.Types.Contains(img.MimeType) ? img.MimeType : "application/octet-stream");
        });

        // ---- ürün / ara reçete sürüm geçmişi (kasa hariç)
        api.MapGet("/history/{collection}/{id}", async (string collection, string id, HistoryService h, CancellationToken ct) =>
            Results.Ok(await h.ListAsync(collection, id, ct))).RequirePerm(Permissions.Reports);
        api.MapGet("/history/{collection}/{id}/{version:long}", async (string collection, string id, long version, HistoryService h, CancellationToken ct) =>
            Results.Ok(await h.GetAsync(collection, id, version, ct))).RequirePerm(Permissions.Reports);

        // ---- kayıtlar (sürüm kontrollü); en sonda: belirli adresler önce eşleşir
        api.MapPut("/{collection}/{id}", async (string collection, string id, int? sort, HttpContext ctx, VersionedWriter w, CollectionRegistry reg,
            BranchService branches, RoleService roles, CancellationToken ct) =>
        {
            if (!await AllowedFor(ctx, reg, branches, roles, collection, id, ct)) throw new ForbiddenException($"{AuditLog.EntityLabel(collection)} kayıtlarını değiştirme yetkiniz yok");
            var body = await ctx.Request.ReadJson();
            if (body.ValueKind != System.Text.Json.JsonValueKind.Object || !body.TryGetProperty("id", out var bid) || bid.ToString() != id)
                throw new DomainException("Gövdedeki id ile adres uyuşmuyor");
            var v = await w.PutAsync(collection, id, body, sort ?? 0, ctx.Request.ExpectedVersion(), ctx.Request.IsForce(), ct);
            return Results.Ok(new { ok = true, version = v });
        });
        api.MapDelete("/{collection}/{id}", async (string collection, string id, HttpContext ctx, VersionedWriter w, CollectionRegistry reg,
            BranchService branches, RoleService roles, CancellationToken ct) =>
        {
            if (!await AllowedFor(ctx, reg, branches, roles, collection, id, ct)) throw new ForbiddenException($"{AuditLog.EntityLabel(collection)} kayıtlarını silme yetkiniz yok");
            await w.DeleteAsync(collection, id, ctx.Request.ExpectedVersion(), ctx.Request.IsForce(), ct);
            return Results.Ok(new { ok = true });
        });
    }

    /// <summary>
    /// Bir şubeye bağlı menüyü değiştirme yetkisi o şubedeki role göre verilir (seçili şubeden bağımsız):
    /// Beykoz'da menü yetkisi olan, Merkez'de izleyici olan biri yalnızca Beykoz menüsünü değiştirebilir.
    /// </summary>
    private static async Task<bool> AllowedFor(HttpContext ctx, CollectionRegistry reg, BranchService branches, RoleService roles, string collection, string id, CancellationToken ct)
    {
        var store = reg.Get(collection);
        if (store.IsSingle) throw new NotFoundException($"Bilinmeyen koleksiyon: {collection}");
        if (collection != "menus") return await ctx.Can(store.Perm);
        var owners = (await branches.ListAsync(ct)).Where(b => b.MenuId == id).Select(b => b.Id).ToList();
        if (owners.Count == 0) return await ctx.Can(store.Perm);
        var catalog = await roles.CatalogAsync(ct);
        var user = ctx.RequiredUser().Entity;
        return owners.Any(b => user.CanIn(store.Perm, b, catalog));
    }
}
