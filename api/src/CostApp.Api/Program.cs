using System.Text.Encodings.Web;
using System.Text.Json.Serialization;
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

builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping; // Türkçe karakterler kaçışsız
    o.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.Never;
    o.SerializerOptions.NumberHandling = JsonNumberHandling.AllowReadingFromString;
});
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ICurrentBranch, HttpCurrentBranch>();
builder.Services.AddScoped<ICurrentUser, HttpCurrentUser>();
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.Configure<Microsoft.AspNetCore.Http.Features.FormOptions>(o => o.MultipartBodyLengthLimit = 30 * 1024 * 1024);
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 30 * 1024 * 1024);
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto;
});

var app = builder.Build();

app.UseForwardedHeaders();
app.UseMiddleware<ErrorHandlingMiddleware>();
app.UseCostAppSecurity();
app.UseDefaultFiles();
app.UseStaticFiles();

app.MapSystemEndpoints();
app.MapFallback("/api/{**rest}", () => Results.Json(new { error = "Bulunamadı" }, statusCode: 404));
app.MapFallbackToFile("index.html");

await InitializeDatabase(app);
app.Run();

static async Task InitializeDatabase(WebApplication app)
{
    var log = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("CostApp");
    var db = app.Services.GetRequiredService<IOptions<DatabaseOptions>>().Value;
    try
    {
        log.LogInformation("Veritabanı şeması kontrol ediliyor… ({Target})", LegacyEnvironment.Describe(db));
        await app.Services.GetRequiredService<DatabaseInitializer>().InitializeAsync();
        log.LogInformation("Veritabanı hazır.");
    }
    catch (Exception e)
    {
        // uygulama yine de açılır (ön yüz ve hata mesajları görünür); ağ engelini ayırt etmek için teşhis yazılır
        log.LogError("Veritabanına bağlanılamadı veya şema oluşturulamadı: {Message}", e.GetBaseException().Message);
        var target = LegacyEnvironment.Describe(db).Split(' ').ElementAtOrDefault(1)?.Split('/')[0];
        if (target is not null && target.LastIndexOf(':') is var i and > 0 && int.TryParse(target[(i + 1)..], out var dbPort))
            await NetworkCheck.LogAsync(target[..i], dbPort, log);
    }
}

public partial class Program;
