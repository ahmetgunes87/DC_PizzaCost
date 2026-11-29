using System.Globalization;
using CostApp.Application.Catalog;
using CostApp.Application.Data;

namespace CostApp.Api.Endpoints;

/// <summary>Herkese açık QR menü sayfası (sunucuda üretilen HTML; betik yok, sıkı içerik güvenliği politikası).</summary>
internal static class QrMenuEndpoints
{
    private static readonly Dictionary<string, (string Allergens, string Kcal, string Table, string Empty, string Note, string Lang, string NotFound)> Txt = new()
    {
        ["tr"] = ("Alerjenler", "kcal", "Masa", "Bu menüde şu an ürün yok.", "Alerjen bilgisi için lütfen personelimize danışın.", "English", "Menü bulunamadı"),
        ["en"] = ("Allergens", "kcal", "Table", "No items on this menu right now.", "Please ask our staff about allergens.", "Türkçe", "Menu not found"),
    };

    /// <summary>Sayfa stili (renk değişkeninden sonrası).</summary>
    private const string Css = """
;--bg:#faf9f7;--fg:#1c1917;--mut:#78716c;--card:#fff;--line:#e7e5e4}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#f5f5f4;--mut:#a8a29e;--card:#1c1917;--line:#292524}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{background:var(--c);color:#fff;padding:20px 16px 14px;text-align:center}header img{max-height:64px;max-width:180px;display:block;margin:0 auto 8px;border-radius:8px}
header h1{margin:0;font-size:22px}header p{margin:4px 0 0;opacity:.9;font-size:13px}
.top{display:flex;justify-content:space-between;gap:8px;max-width:720px;margin:0 auto;padding:10px 16px 0;font-size:13px}.top a{color:var(--c);text-decoration:none;font-weight:600}
nav{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);overflow-x:auto;white-space:nowrap;padding:10px 12px;scrollbar-width:none}
nav a{display:inline-block;margin-right:6px;padding:6px 12px;border-radius:999px;background:var(--card);border:1px solid var(--line);color:var(--fg);text-decoration:none;font-size:13px}
main{max-width:720px;margin:0 auto;padding:4px 16px 40px}h2{font-size:18px;margin:22px 0 8px;color:var(--c)}
.item{display:flex;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px}
.item img{width:88px;height:88px;object-fit:cover;border-radius:10px;flex-shrink:0}.body{flex:1;min-width:0}
.row{display:flex;justify-content:space-between;gap:10px;align-items:baseline}h3{margin:0;font-size:16px}.price{font-weight:700;white-space:nowrap}
.desc{margin:4px 0 0;color:var(--mut);font-size:13px}.meta{margin:6px 0 0;font-size:12px;color:var(--mut);display:flex;gap:10px;flex-wrap:wrap}.al{color:#b45309}
.menus{display:flex;gap:6px;flex-wrap:wrap;max-width:720px;margin:10px auto 0;padding:0 16px}.menus a{font-size:13px;padding:4px 10px;border-radius:8px;border:1px solid var(--line);color:var(--fg);text-decoration:none}.menus a.on{background:var(--c);color:#fff;border-color:var(--c)}
footer{max-width:720px;margin:0 auto;padding:0 16px 32px;color:var(--mut);font-size:12px;text-align:center}
</style></head><body>

""";

    /// <summary>HTML kaçışı: yalnızca &amp; &lt; &gt; " ' (Türkçe karakterler olduğu gibi).</summary>
    private static string E(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new System.Text.StringBuilder(s.Length + 16);
        foreach (var ch in s)
            sb.Append(ch switch { '&' => "&amp;", '<' => "&lt;", '>' => "&gt;", '"' => "&quot;", '\'' => "&#39;", _ => ch.ToString() });
        return sb.ToString();
    }

    private static string Price(decimal v, string cur)
    {
        var whole = v == Math.Truncate(v);
        return v.ToString(whole ? "#,##0" : "#,##0.00", CultureInfo.GetCultureInfo("tr-TR")) + " " + cur;
    }

    public static void MapQrMenu(this IEndpointRouteBuilder app)
    {
        app.MapGet("/qr/{token}/img/{id}", async (string token, string id, HttpContext ctx, QrMenuService qr, ImageService images, CancellationToken ct) =>
        {
            if (!await qr.ImageAllowedAsync(token, id, ct)) return Results.NotFound();
            var img = await images.GetAsync(id, ct);
            ctx.Response.Headers.CacheControl = "public, max-age=86400";
            ctx.Response.Headers.ContentSecurityPolicy = "default-src 'none'";
            return Results.Bytes(img.Data, ImageService.Types.Contains(img.MimeType) ? img.MimeType : "application/octet-stream");
        });
        app.MapGet("/qr/{token}", (string token, HttpContext ctx, QrMenuService qr, CancellationToken ct) => Page(token, null, ctx, qr, ct));
        app.MapGet("/qr/{token}/{menuId}", (string token, string menuId, HttpContext ctx, QrMenuService qr, CancellationToken ct) => Page(token, menuId, ctx, qr, ct));
    }

    private static async Task<IResult> Page(string token, string? menuId, HttpContext ctx, QrMenuService qr, CancellationToken ct)
    {
        var lang = ctx.Request.Query["lang"] == "en" ? "en" : "tr";
        var table = ctx.Request.Query["masa"].ToString();
        if (table.Length > 20) table = table[..20];
        ctx.Response.Headers.ContentSecurityPolicy = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
        ctx.Response.Headers.CacheControl = "no-cache";
        var m = await qr.MenuAsync(token, menuId ?? "", lang == "en", ct);
        var t = Txt[lang];
        if (m is null)
            return Results.Content($"<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>{E(t.NotFound)}</title></head>\n<body style=\"font:16px system-ui;text-align:center;padding:60px 20px;color:#57534e\">{E(t.NotFound)}</body></html>",
                "text/html; charset=utf-8", statusCode: 404);
        string Q(params (string K, string V)[] extra)
        {
            var parts = new List<string>();
            if (table.Length > 0) parts.Add($"masa={Uri.EscapeDataString(table)}");
            parts.AddRange(extra.Select(x => $"{x.K}={Uri.EscapeDataString(x.V)}"));
            return parts.Count > 0 ? "?" + string.Join("&", parts) : "";
        }
        var b = $"/qr/{Uri.EscapeDataString(token)}";
        var sb = new System.Text.StringBuilder();
        sb.Append("<!doctype html><html lang=\"").Append(lang == "en" ? "en" : "tr").Append("\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n");
        sb.Append("<title>").Append(E(m.Title)).Append(" · ").Append(E(m.MenuName)).Append("</title><meta name=\"robots\" content=\"noindex\">\n<style>\n");
        sb.Append(":root{--c:").Append(m.Color).Append(Css);
        sb.Append("<header>");
        if (m.Logo is not null) sb.Append("<img src=\"").Append(E(m.Logo)).Append("\" alt=\"\">");
        sb.Append("<h1>").Append(E(m.Title)).Append("</h1><p>").Append(E(m.MenuName));
        if (table.Length > 0) sb.Append(" · ").Append(E(t.Table)).Append(' ').Append(E(table));
        sb.Append("</p></header>\n<div class=\"top\"><span></span>");
        if (m.English) sb.Append("<a href=\"").Append(b).Append('/').Append(Uri.EscapeDataString(m.MenuId)).Append(lang == "en" ? Q() : Q(("lang", "en"))).Append("\">").Append(E(t.Lang)).Append("</a>");
        sb.Append("</div>\n");
        if (m.Menus.Count > 1)
        {
            sb.Append("<div class=\"menus\">");
            foreach (var x in m.Menus)
                sb.Append("<a class=\"").Append(x.Id == m.MenuId ? "on" : "").Append("\" href=\"").Append(b).Append('/').Append(Uri.EscapeDataString(x.Id))
                  .Append(lang == "en" ? Q(("lang", "en")) : Q()).Append("\">").Append(E(x.Name)).Append("</a>");
            sb.Append("</div>");
        }
        sb.Append('\n');
        if (m.Categories.Count > 1)
        {
            sb.Append("<nav>");
            for (var k = 0; k < m.Categories.Count; k++) sb.Append("<a href=\"#c").Append(k).Append("\">").Append(E(m.Categories[k].Name)).Append("</a>");
            sb.Append("</nav>");
        }
        sb.Append("\n<main>");
        if (m.Categories.Count == 0) sb.Append("<p style=\"text-align:center;color:var(--mut);margin-top:40px\">").Append(E(t.Empty)).Append("</p>");
        for (var k = 0; k < m.Categories.Count; k++)
        {
            var c = m.Categories[k];
            sb.Append("\n    <section id=\"c").Append(k).Append("\"><h2>").Append(E(c.Name)).Append("</h2>");
            foreach (var i in c.Items)
            {
                sb.Append("\n        <article class=\"item").Append(i.Image is null ? "" : " has-img").Append("\">");
                if (i.Image is not null) sb.Append("<img src=\"").Append(E(i.Image)).Append("\" alt=\"\" loading=\"lazy\">");
                sb.Append("<div class=\"body\"><div class=\"row\"><h3>").Append(E(i.Name)).Append("</h3><span class=\"price\">").Append(E(Price(i.Price, m.Currency))).Append("</span></div>");
                if (i.Description.Length > 0) sb.Append("<p class=\"desc\">").Append(E(i.Description)).Append("</p>");
                if (i.Allergens.Count > 0 || i.Kcal is not null)
                {
                    sb.Append("<p class=\"meta\">");
                    if (i.Allergens.Count > 0) sb.Append("<span class=\"al\">").Append(E(t.Allergens)).Append(": ").Append(string.Join(", ", i.Allergens.Select(E))).Append("</span>");
                    if (i.Kcal is not null) sb.Append("<span>").Append(i.Kcal).Append(' ').Append(t.Kcal).Append("</span>");
                    sb.Append("</p>");
                }
                sb.Append("</div></article>");
            }
            sb.Append("\n    </section>");
        }
        sb.Append("</main>\n<footer>");
        if (m.Footer.Length > 0) sb.Append("<p>").Append(E(m.Footer)).Append("</p>");
        sb.Append("<p>").Append(E(t.Note)).Append("</p></footer>\n</body></html>");
        var html = sb.ToString();
        return Results.Content(html, "text/html; charset=utf-8");
    }
}
