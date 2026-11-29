using System.Globalization;
using CostApp.Application.Abstractions;
using CostApp.Application.Costing;
using CostApp.Application.Data;
using CostApp.Application.Identity;
using CostApp.Application.Inventory;
using CostApp.Application.Planning;
using CostApp.Domain.Notifications;
using CostApp.Domain.Organization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace CostApp.Application.Notifications;

/// <summary>
/// Fiyat ve maliyet alarmları: durum, son bilinen durumla (AlertState) karşılaştırılır; yalnızca değişimler bildirim üretir.
///   price     hammadde paket fiyatı %X ve üzeri arttı (etkilenen ürünlerle)
///   foodcost  ürünün food cost'u uyarı eşiğinin üstüne çıktı
///   stock     hammadde minimum stoğun altına indi (şube bazında)
///   variance  yeni sayım döneminde açıklanamayan kayıp eşiğin üstünde (şube bazında)
///   budget    bu gidişle ay sonu food cost / satın alma hedefi aşılıyor (şube bazında)
/// İlk çalışma (durum boşken) yalnızca mevcut durumu kaydeder.
/// </summary>
public sealed class AlertService(IAppDbContext db, AppDataService data, StockService stock, BudgetService budget, BranchOverride over, RoleService roles,
    IMailSender mail, IClock clock, IEnumerable<IWeeklyReporter> reporters, ILogger<AlertService> log)
{
    private static readonly CultureInfo Tr = CultureInfo.GetCultureInfo("tr-TR");
    public static string P1(decimal v) => "%" + Math.Round(v, 1, MidpointRounding.AwayFromZero).ToString("#,##0.###", Tr);
    public static string Money(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero).ToString("#,##0.00", Tr) + " ₺";
    private static string Inv(decimal v) => (v / 1.000000000000000000000000000000000m).ToString(CultureInfo.InvariantCulture);

    public sealed record Note(string Kind, string Severity, string Title, string? Body, string? Link);

    public async Task<List<Note>> EvaluateAsync(CancellationToken ct)
    {
        var all = CatalogSnapshot.From(await data.LoadAsync(ct));
        var st = await db.AlertState.AsNoTracking().Where(s => !s.Key.StartsWith("digest:")).ToDictionaryAsync(s => s.Key, s => s.Value, ct);
        var first = !st.ContainsKey("init");
        var next = new Dictionary<string, string>();
        var notes = new List<Note>();
        var fcNow = FoodCost.Of(all);
        var warn = all.Setting("warningFoodCostPct", 35);

        // 1) hammadde zammı
        var pricePct = all.Setting("alertPriceIncreasePct", 10);
        var raised = new List<(Catalog.IngredientDto I, decimal Prev)>();
        foreach (var i in all.Ingredients.Where(i => i.Id is not null))
        {
            var k = $"price:{i.Id}";
            decimal? prev = st.TryGetValue(k, out var pv) && decimal.TryParse(pv, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : null;
            next[k] = Inv(i.PackagePrice ?? 0);
            if (!first && pricePct > 0 && prev is > 0 && (i.PackagePrice ?? 0) >= prev.Value * (1 + pricePct / 100) - 0.000000001m) raised.Add((i, prev.Value));
        }
        foreach (var (i, prev) in raised.Take(15))
        {
            var now = i.PackagePrice ?? 0;
            var pct = (now - prev) / prev * 100;
            var before = all with { Ingredients = [.. all.Ingredients.Select(x => x.Id == i.Id ? Clone(x, prev) : x)] };
            var fcBefore = FoodCost.Of(before);
            var aff = FoodCost.AffectedProducts(all, new HashSet<string> { i.Id! }).Select(id => fcNow.GetValueOrDefault(id)).OfType<ProductFoodCost>()
                .OrderByDescending(p => p.FoodCostPct ?? 0).ToList();
            var lines = aff.Take(8).Select(p =>
            {
                var b = fcBefore.GetValueOrDefault(p.ProductId);
                return $"{p.Name}: maliyet {Money(b?.Cost ?? p.Cost)} → {Money(p.Cost)}{(p.FoodCostPct is { } f ? $", food cost {P1(b?.FoodCostPct ?? f)} → {P1(f)}" : "")}";
            });
            notes.Add(new Note(Notification.Price, pct >= pricePct * 2 ? "high" : "medium", $"{i.Name} {P1(pct)} zamlandı ({Money(prev)} → {Money(now)})",
                aff.Count > 0 ? $"Etkilenen {aff.Count} ürün{(aff.Count > 8 ? " (en yüksek food cost 8)" : "")}:\n{string.Join("\n", lines)}" : "Menüdeki ürünlerde kullanılmıyor.",
                $"/hammaddeler?id={i.Id}"));
        }
        if (raised.Count > 15)
            notes.Add(new Note(Notification.Price, "medium", $"{raised.Count - 15} hammaddede daha %{Inv(pricePct)}+ zam", string.Join(", ", raised.Skip(15).Take(25).Select(x => x.I.Name)), "/hammaddeler"));

        // 2) food cost eşiği
        if (all.Flag("alertFoodCost", true))
        {
            var crossed = new List<ProductFoodCost>();
            foreach (var (id, p) in fcNow)
            {
                var k = $"fc:{id}";
                var now = p.FoodCostPct is { } f && f > (p.Warn ?? warn) ? "bad" : "ok";
                next[k] = now;
                if (!first && now == "bad" && st.GetValueOrDefault(k) == "ok") crossed.Add(p);
            }
            crossed = [.. crossed.OrderByDescending(p => p.FoodCostPct)];
            if (crossed.Count == 1)
            {
                var p = crossed[0];
                notes.Add(new Note(Notification.FoodCost, "high", $"{p.Name} food cost {P1(p.FoodCostPct!.Value)} (eşik {P1(p.Warn ?? warn)})",
                    $"Maliyet {Money(p.Cost)}, satış fiyatı {Money(p.Price ?? 0)}.", $"/urunler/{p.ProductId}"));
            }
            else if (crossed.Count > 1)
            {
                notes.Add(new Note(Notification.FoodCost, "high", $"{crossed.Count} ürünün food cost'u {P1(warn)} eşiğini aştı",
                    string.Join("\n", crossed.Take(12).Select(p => $"{p.Name}: {P1(p.FoodCostPct!.Value)} (maliyet {Money(p.Cost)}, fiyat {Money(p.Price ?? 0)})")), "/urunler"));
            }
        }
        else foreach (var id in fcNow.Keys) next[$"fc:{id}"] = st.GetValueOrDefault($"fc:{id}") ?? "ok";

        // 3–5) şube bazında: düşük stok, sayım kaybı, bütçe (birden çok şube varsa başlıkta şube adı)
        var branches = await db.Branches.AsNoTracking().Where(b => b.Active).OrderBy(b => b.SortOrder).ThenBy(b => b.Name).Select(b => new { b.Id, b.Name }).ToListAsync(ct);
        if (branches.Count == 0) branches.Add(new { Id = Branch.MainId, Name = "" });
        var multi = branches.Count > 1;
        var ingById = all.Ingredients.Where(i => i.Id is not null).GroupBy(i => i.Id!).ToDictionary(g => g.Key, g => g.Last());
        foreach (var branch in branches)
        {
            string Bk(string k) => branch.Id == Branch.MainId ? k : k[..k.IndexOf(':')] + $":{branch.Id}:" + k[(k.IndexOf(':') + 1)..];
            var tag = multi ? $"{branch.Name}: " : "";
            // yeni eklenen şubenin ilk değerlendirmesi sessizdir
            var bFirst = first || (branch.Id != Branch.MainId && !st.ContainsKey($"binit:{branch.Id}"));
            next[$"binit:{branch.Id}"] = "1";
            await over.RunAsync(branch.Id, async () =>
            {
                if (all.Flag("alertLowStock", true)) await LowStock(all, branch.Id, tag, bFirst, Bk, st, next, notes, ct);
                await VarianceAlert(all, ingById, tag, bFirst, Bk, st, next, notes, ct);
                await BudgetAlert(tag, bFirst, Bk, st, next, notes, ct);
                return 0;
            });
        }
        next["init"] = "1";

        // kaydet
        var created = new List<(Note Note, long Id)>();
        var now2 = clock.UtcNow;
        var rows = notes.Select(n => (n, Notification.Create(now2, n.Kind, n.Severity, n.Title, n.Body, n.Link))).ToList();
        db.Notifications.AddRange(rows.Select(r => r.Item2));
        var states = await db.AlertState.Where(s => next.Keys.Contains(s.Key)).ToDictionaryAsync(s => s.Key, ct);
        foreach (var (k, v) in next)
        {
            if (st.TryGetValue(k, out var old) && old == v) continue;
            if (states.TryGetValue(k, out var row)) row.Set(v, now2);
            else db.AlertState.Add(AlertState.Create(k, v, now2));
        }
        await db.SaveChangesAsync(ct);
        created.AddRange(rows.Select(r => (r.n, r.Item2.Id)));
        await EmailInstant(created, all.Settings["businessName"]?.ToString() is { Length: > 0 } bn ? bn : "Restoran", ct);
        return notes;
    }

    private static Catalog.IngredientDto Clone(Catalog.IngredientDto x, decimal price)
    {
        var c = System.Text.Json.JsonSerializer.Deserialize<Catalog.IngredientDto>(System.Text.Json.JsonSerializer.Serialize(x, Common.Json.Options), Common.Json.Options)!;
        c.PackagePrice = price;
        return c;
    }

    private async Task LowStock(CatalogSnapshot all, string branchId, string tag, bool bFirst, Func<string, string> bk, Dictionary<string, string?> st,
        Dictionary<string, string> next, List<Note> notes, CancellationToken ct)
    {
        var qty = await stock.CurrentQty(ct);
        var mins = await stock.MinStocksAsync(branchId, ct);
        var low = new List<(Catalog.IngredientDto I, decimal Q, decimal Min)>();
        foreach (var i in all.Ingredients.Where(i => i.Id is not null))
        {
            if (!mins.TryGetValue(i.Id!, out var min) || min <= 0) continue;
            var k = bk($"stock:{i.Id}");
            var q = qty.GetValueOrDefault(i.Id!);
            var now = q < min ? "low" : "ok";
            next[k] = now;
            if (!bFirst && now == "low" && st.GetValueOrDefault(k) != "low") low.Add((i, q, min));
        }
        if (low.Count == 0) return;
        static string Unit(Catalog.IngredientDto i, decimal v)
        {
            var big = Math.Abs(v) >= 1000 && i.Unit is "g" or "ml";
            return big ? $"{(Math.Round(v / 10, MidpointRounding.AwayFromZero) / 100m).ToString("#,##0.###", Tr)} {(i.Unit == "g" ? "kg" : "lt")}"
                : $"{Math.Round(v, 2, MidpointRounding.AwayFromZero).ToString("#,##0.###", Tr)} {i.Unit}";
        }
        notes.Add(new Note(Notification.Stock, low.Any(x => x.Q <= 0) ? "high" : "medium",
            tag + (low.Count == 1 ? $"{low[0].I.Name} minimum stoğun altında" : $"{low.Count} hammadde minimum stoğun altında"),
            string.Join("\n", low.Take(15).Select(x => $"{x.I.Name}: {Unit(x.I, x.Q)} (min. {Unit(x.I, x.Min)})")), "/siparis"));
    }

    private async Task VarianceAlert(CatalogSnapshot all, Dictionary<string, Catalog.IngredientDto> ingById, string tag, bool bFirst, Func<string, string> bk,
        Dictionary<string, string?> st, Dictionary<string, string> next, List<Note> notes, CancellationToken ct)
    {
        var varPct = all.Setting("alertVariancePct", 10);
        var dates = (await stock.CountDatesAsync(ct)).Select(d => d.Date).ToList();
        if (dates.Count < 2) return;
        var (to, from) = (dates[0], dates[1]);
        var k = bk($"variance:{from}:{to}");
        next[k] = "1";
        if (bFirst || st.ContainsKey(k) || varPct <= 0) return;
        var rows = await stock.VarianceAsync(from, to, ct);
        var bad = rows.Select(r => (Ing: ingById.GetValueOrDefault(r.IngredientId), R: r))
            .Where(x => x.Ing is not null && x.R.Counted && x.R.Sold > 0)
            .Select(x =>
            {
                var unit = (x.Ing!.PackagePrice ?? 0) * (1 + (x.Ing.VatPct ?? 0) / 100) / (x.Ing.PackageSize is null or 0 ? 1 : x.Ing.PackageSize.Value);
                return (x.Ing, Value: x.R.Unexplained * unit, Pct: x.R.Unexplained / x.R.Sold * 100);
            })
            .Where(x => x.Pct > varPct && x.Value >= 50).OrderByDescending(x => x.Value).ToList();
        if (bad.Count == 0) return;
        var total = bad.Sum(x => x.Value);
        notes.Add(new Note(Notification.Variance, "high",
            $"{tag}Sayım {from[8..]}.{from[5..7]}–{to[8..]}.{to[5..7]}: {bad.Count} hammaddede açıklanamayan kayıp ({Money(total)})",
            string.Join("\n", bad.Take(10).Select(x => $"{x.Ing!.Name}: {Money(x.Value)} (teorik tüketimin {P1(x.Pct)}'i)")), "/varyans"));
    }

    private async Task BudgetAlert(string tag, bool bFirst, Func<string, string> bk, Dictionary<string, string?> st, Dictionary<string, string> next, List<Note> notes,
        CancellationToken ct)
    {
        var bp = await budget.ProgressDataAsync(null, ct);
        if (bp.Target is null || bp.Elapsed < 7 || bp.Revenue <= 0) return;
        var checks = new List<(string Key, bool Over, string Title, string Body)>();
        if (bp.Target.FoodCostPct is { } tf && bp.FoodCostPct is { } af)
            checks.Add(("fc", af > tf + 1, $"{tag}Bu gidişle ay sonu food cost {P1(af)}, hedef {P1(tf)}", $"Ay içi ciro {Money(bp.Revenue)}, satış maliyeti {Money(bp.Cost)}."));
        if (bp.Target.Purchases is { } tp && tp != 0 && bp.ForecastPurchases is { } fp)
            checks.Add(("buy", fp > tp, $"{tag}Satın alma bu gidişle ay sonu {Money(fp)}, bütçe {Money(tp)}", $"Şu ana kadar {Money(bp.Purchases)} ({bp.Elapsed}/{bp.DaysInMonth} gün)."));
        foreach (var c in checks)
        {
            var k = bk($"budget:{c.Key}:{bp.Month}");
            var now = c.Over ? "over" : "ok";
            next[k] = now;
            if (!bFirst && now == "over" && st.GetValueOrDefault(k) != "over") notes.Add(new Note(Notification.Budget, "medium", c.Title, c.Body, "/butce"));
        }
    }

    // ---------------------------------------------------------------- e-posta
    private string AppUrl => (Environment.GetEnvironmentVariable("APP_URL") ?? "").TrimEnd('/');
    private string Fmt(Note n) => $"• {n.Title}{(string.IsNullOrEmpty(n.Body) ? "" : $"\n  {n.Body.Replace("\n", "\n  ", StringComparison.Ordinal)}")}{(AppUrl.Length > 0 && !string.IsNullOrEmpty(n.Link) ? $"\n  {AppUrl}/#{n.Link}" : "")}";

    private async Task<List<(string Email, string Name, NotifyPrefs Prefs)>> Recipients(CancellationToken ct)
    {
        var catalog = await roles.CatalogAsync(ct);
        return [.. (await db.Users.AsNoTracking().Where(u => u.Active && u.Email != null).ToListAsync(ct))
            .Select(u => (u.Email!, u.DisplayName, NotificationService.PrefsOf(u.Role, u.NotifyPrefs, catalog)))];
    }

    private async Task EmailInstant(List<(Note Note, long Id)> created, string business, CancellationToken ct)
    {
        if (!mail.Enabled || created.Count == 0) return;
        foreach (var r in await Recipients(ct))
        {
            if (r.Prefs.EmailMode != "instant") continue;
            var mine = created.Where(n => r.Prefs.Kinds.Contains(n.Note.Kind)).Select(n => n.Note).ToList();
            if (mine.Count == 0) continue;
            var subject = mine.Count == 1 ? $"{business}: {mine[0].Title}" : $"{business}: {mine.Count} yeni maliyet uyarısı";
            await mail.SendAsync(r.Email, subject, $"Merhaba {r.Name},\n\n{string.Join("\n\n", mine.Select(Fmt))}\n\n— Maliyet Yönetimi", ct);
        }
    }

    /// <summary>Günlük (her sabah 08:00 sonrası) ve haftalık (pazartesi) özet.</summary>
    public async Task<int> SendDigestsAsync(CancellationToken ct)
    {
        if (!mail.Enabled) return 0;
        var local = clock.UtcNow.AddHours(3); // Türkiye saati
        if (local.Hour < 8) return 0;
        var today = local.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var settings = (await data.LoadAsync(ct))["settings"];
        var business = settings?["businessName"]?.ToString() is { Length: > 0 } b ? b : "Restoran";
        var sent = 0;
        var users = await db.Users.AsNoTracking().Where(u => u.Active && u.Email != null).ToListAsync(ct);
        var catalog = await roles.CatalogAsync(ct);
        foreach (var u in users)
        {
            var p = NotificationService.PrefsOf(u.Role, u.NotifyPrefs, catalog);
            if (p.EmailMode != "daily" && !(p.EmailMode == "weekly" && local.DayOfWeek == DayOfWeek.Monday)) continue;
            var key = $"digest:{u.Id}";
            var state = await db.AlertState.FirstOrDefaultAsync(s => s.Key == key, ct);
            if (state?.Value == today) continue;
            var since = state?.Value is { } last ? DateTime.SpecifyKind(DateTime.ParseExact($"{last}T05:00:00", "yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture), DateTimeKind.Utc)
                : clock.UtcNow.AddDays(p.EmailMode == "weekly" ? -7 : -1);
            var items = await db.Notifications.AsNoTracking().Where(n => n.At > since && p.Kinds.Contains(n.Kind)).OrderByDescending(n => n.At).Take(100).ToListAsync(ct);
            if (state is null) db.AlertState.Add(AlertState.Create(key, today, clock.UtcNow)); else state.Set(today, clock.UtcNow);
            await db.SaveChangesAsync(ct);
            if (items.Count == 0) continue;
            var label = p.EmailMode == "weekly" ? "Haftalık" : "Günlük";
            var body = string.Join("\n\n", Notification.Kinds.Select(k => (k, l: items.Where(i => i.Kind == k).ToList())).Where(x => x.l.Count > 0)
                .Select(x => $"{Notification.KindLabel[x.k]} ({x.l.Count})\n{string.Join("\n", x.l.Select(n => Fmt(new Note(n.Kind, n.Severity, n.Title, n.Body, n.Link))))}"));
            if (await mail.SendAsync(u.Email!, $"{business}: {label} maliyet özeti ({items.Count} uyarı)", $"Merhaba {u.DisplayName},\n\n{body}\n\n— Maliyet Yönetimi", ct)) sent++;
        }
        return sent;
    }

    /// <summary>Haftalık içgörü raporu: ayarda açıksa pazartesi 08:00'dan sonra her aktif şube için bir kez.</summary>
    public async Task<int> WeeklyReportsAsync(CancellationToken ct)
    {
        var reporter = reporters.FirstOrDefault();
        if (reporter is null) return 0;
        var all = await data.LoadAsync(ct);
        if (all["settings"] is not System.Text.Json.Nodes.JsonObject settings || !reporter.Enabled(settings)) return 0;
        var local = clock.UtcNow.AddHours(3);
        if (local.DayOfWeek != DayOfWeek.Monday || local.Hour < 8) return 0;
        var branches = await db.Branches.AsNoTracking().Where(b => b.Active).OrderBy(b => b.SortOrder).ThenBy(b => b.Name).ToListAsync(ct);
        var made = 0;
        foreach (var b in branches)
        {
            await over.RunAsync(b.Id, async () =>
            {
                if (await reporter.HasReportThisWeekAsync(ct)) return 0;
                var first = await reporter.CreateAsync(ct);
                made++;
                var n = new Note(Notification.Insight, "low", $"{(branches.Count > 1 ? $"{b.Name}: " : "")}Haftalık içgörü raporu hazır", first.Length > 400 ? first[..400] : first, "/asistan");
                var row = Notification.Create(clock.UtcNow, n.Kind, n.Severity, n.Title, n.Body, n.Link);
                db.Notifications.Add(row);
                await db.SaveChangesAsync(ct);
                await EmailInstant([(n, row.Id)], settings["businessName"]?.ToString() is { Length: > 0 } bn ? bn : "Restoran", ct);
                return 0;
            });
        }
        if (made > 0) log.LogInformation("Haftalık içgörü raporu: {Count} şube", made);
        return made;
    }
}
