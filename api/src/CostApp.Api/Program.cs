using CostApp.Api.Endpoints;
using CostApp.Api.Infrastructure;
using CostApp.Application;
using CostApp.Application.Abstractions;
using CostApp.Infrastructure;
using CostApp.Infrastructure.Persistence;
using Microsoft.Extensions.Options;

// ön yüz: yayında wwwroot; geliştirmede depo kökündeki derlenmiş dist klasörü
var devDist = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../dist"));
var webRoot = Directory.Exists(Path.Combine(AppContext.BaseDirectory, "wwwroot")) || !Directory.Exists(devDist) ? null : devDist;
var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = args, WebRootPath = webRoot });

// Node sürümündeki PORT değişkeni de geçerli
if (builder.Configuration["PORT"] is { Length: > 0 } port && int.TryParse(port, out var p) && builder.Configuration["ASPNETCORE_URLS"] is null)
    builder.WebHost.UseUrls($"http://0.0.0.0:{p}");

// Node sürümüyle aynı JSON: camelCase, Türkçe karakterler kaçışsız, ondalıklar gereksiz sıfırsız
builder.Services.ConfigureHttpJsonOptions(o => CostApp.Application.Common.Json.Configure(o.SerializerOptions));
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ICurrentBranch, HttpCurrentBranch>();
builder.Services.AddScoped<ICurrentUser, HttpCurrentUser>();
builder.Services.AddSingleton(new CostApp.Application.Identity.SetupCode(Path.Combine(builder.Environment.ContentRootPath, "logs", "ilk-kurulum-kodu.txt")));
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.AddSingleton<AlertScheduler>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<AlertScheduler>());
builder.Services.Configure<Microsoft.AspNetCore.Http.Features.FormOptions>(o => o.MultipartBodyLengthLimit = 30 * 1024 * 1024);
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 30 * 1024 * 1024);
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto;
});

var app = builder.Build();
// geçici teşhis: uygulamayı kimin uyandırdığı ve kapanışı neyin tetiklediği (Diagnostics:Lifecycle=false ile kapatılır)
var lifecycleDiag = app.Configuration.GetValue("Diagnostics:Lifecycle", false);

app.UseForwardedHeaders();
if (lifecycleDiag)
{
    var firstRequest = 0;
    app.Use(async (ctx, next) =>
    {
        if (Interlocked.Exchange(ref firstRequest, 1) == 0)
            app.Logger.LogWarning("İlk istek: {Method} {Path} UA={UA} IP={IP} CF-IP={CfIp} XFF={Xff}",
                ctx.Request.Method, ctx.Request.Path, ctx.Request.Headers.UserAgent.ToString(),
                ctx.Connection.RemoteIpAddress, ctx.Request.Headers["CF-Connecting-IP"].ToString(),
                ctx.Request.Headers["X-Forwarded-For"].ToString());
        await next();
    });
}
app.UseMiddleware<ErrorHandlingMiddleware>();
app.UseCostAppSecurity();
app.UseSessions();
app.UseAlertTrigger();
app.UseDefaultFiles();
app.UseStaticFiles();

app.MapSystemEndpoints();
app.MapAuthEndpoints();
app.MapQrMenu();
var api = app.MapGroup("/api").RequireSession();
api.MapSystemInfo();
api.MapAdminEndpoints();
api.MapOperationsEndpoints();
api.MapNotificationEndpoints(app.Environment);
api.MapAiEndpoints(app.Environment);
api.MapMailSettingsEndpoints();
api.MapDataEndpoints();
app.MapFallback("/api/{**rest}", () => Results.Json(new { error = "Bulunamadı" }, statusCode: 404));
app.MapFallbackToFile("index.html");

await InitializeDatabase(app);
CleanOldLogs(app);
var started = DateTime.UtcNow;
// IIS uygulamayı boşta kalınca kapatır, ilk istekte yeniden açar; olağan kapanış yazılmaz.
// Uygulama 10 dakikadan kısa sürede kapanıyorsa (sık yeniden başlama) bir kez uyarı yazılır.
app.Lifetime.ApplicationStopping.Register(() =>
{
    var up = DateTime.UtcNow - started;
    if (lifecycleDiag)
        app.Logger.LogWarning("Kapanma tetiklendi ({Uptime:mm\\:ss} sonra). Çağrı yığını:\n{StackTrace}", up, Environment.StackTrace);
    else if (up < TimeSpan.FromMinutes(10))
        app.Logger.LogWarning("Uygulama {Uptime:mm\\:ss} sonra kapandı. Sık oluyorsa Plesk'te uygulama havuzunun boşta kalma süresini (idle timeout) artırın.", up);
    else
        app.Logger.LogDebug("Uygulama kapanıyor (çalışma süresi {Uptime:g}).", up);
});
app.Run();

// IIS her açılışta yeni bir logs/stdout_*.log dosyası açar; 14 günden eski olanlar silinir
static void CleanOldLogs(WebApplication app)
{
    try
    {
        var dir = Path.Combine(app.Environment.ContentRootPath, "logs");
        if (!Directory.Exists(dir)) return;
        // 14 günden eskiler ve 1 saatten eski boş dosyalar (IIS her açılışta dosya açar; çoğu boş kalır)
        foreach (var f in new DirectoryInfo(dir).GetFiles("stdout_*.log").Where(f => f.LastWriteTimeUtc < DateTime.UtcNow.AddDays(-14)
                     || (f.Length == 0 && f.LastWriteTimeUtc < DateTime.UtcNow.AddHours(-1))))
            try { f.Delete(); } catch (IOException) { /* kullanımda */ }
    }
    catch (Exception e) { app.Logger.LogWarning("Eski günlük dosyaları silinemedi: {Message}", e.Message); }
}

static async Task InitializeDatabase(WebApplication app)
{
    var log = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("CostApp");
    var db = app.Services.GetRequiredService<IOptions<DatabaseOptions>>().Value;
    try
    {
        log.LogDebug("Veritabanı şeması kontrol ediliyor… ({Target})", LegacyEnvironment.Describe(db));
        await app.Services.GetRequiredService<DatabaseInitializer>().InitializeAsync();
        log.LogDebug("Veritabanı hazır.");
        await using var scope = app.Services.CreateAsyncScope();
        // Excel başlangıç verisi yalnızca açıkça istenirse ve veritabanı boşsa yüklenir (deneme ortamı)
        var seedOnEmpty = app.Configuration["DB_AUTO_SEED"] ?? app.Configuration["Database:SeedOnEmpty"];
        var data = scope.ServiceProvider.GetRequiredService<CostApp.Application.Data.AppDataService>();
        if (seedOnEmpty is not null && new[] { "1", "true", "yes", "evet" }.Contains(seedOnEmpty.ToLowerInvariant()) && await data.IsEmptyAsync(CancellationToken.None))
        {
            log.LogInformation("Veritabanı boş; Excel başlangıç verisi yükleniyor…");
            using var seed = scope.ServiceProvider.GetRequiredService<CostApp.Application.Data.ISeedSource>().Read();
            await data.ReplaceAllAsync(seed.RootElement, CancellationToken.None);
        }
        var auth = scope.ServiceProvider.GetRequiredService<CostApp.Application.Identity.AuthService>();
        await auth.PrepareSetupAsync(CancellationToken.None);
        if (auth.SetupRequired)
            log.LogWarning("Henüz kullanıcı yok. İlk yönetici hesabı için uygulamayı açın ve kurulum kodunu girin. Kod şu dosyada: {File}",
                scope.ServiceProvider.GetRequiredService<CostApp.Application.Identity.SetupCode>().FilePath);
    }
    catch (Exception e)
    {
        // uygulama yine de açılır (ön yüz ve hata mesajları görünür); ağ engelini ayırt etmek için teşhis yazılır
        log.LogError("Veritabanına bağlanılamadı veya şema oluşturulamadı: {Message}", e.GetBaseException().Message);
        if (e.GetBaseException().Message.Contains("already exists", StringComparison.OrdinalIgnoreCase))
            log.LogError("Bu önekle ({Prefix}) başka bir uygulamanın tabloları var (ör. eski Node.js sürümü). appsettings.Production.json içinde Database:TablePrefix için farklı bir önek verin (ör. \"pc_\").",
                app.Configuration["Database:TablePrefix"] ?? "cost_");
        var target = LegacyEnvironment.Describe(db).Split(' ').ElementAtOrDefault(1)?.Split('/')[0];
        if (target is not null && target.LastIndexOf(':') is var i and > 0 && int.TryParse(target[(i + 1)..], out var dbPort))
            await NetworkCheck.LogAsync(target[..i], dbPort, log);
    }
}

public partial class Program;
