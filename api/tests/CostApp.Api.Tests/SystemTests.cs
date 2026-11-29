using System.Net;
using System.Net.Http.Json;

namespace CostApp.Api.Tests;

public class SystemTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    [Fact]
    public async Task Health_veritabanina_baglanir()
    {
        var r = await factory.CreateClient().GetFromJsonAsync<Dictionary<string, bool>>("/api/health");
        Assert.True(r!["ok"]);
    }

    [Fact]
    public async Task Ozel_baslik_olmadan_degisiklik_istegi_reddedilir()
    {
        var c = factory.CreateClient();
        var r = await c.PostAsync("/api/branches", JsonContent.Create(new { name = "x" }));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("Geçersiz istek", (await r.Content.ReadFromJsonAsync<Dictionary<string, string>>())!["error"]);
    }

    [Fact]
    public async Task Bilinmeyen_api_adresi_404_doner()
    {
        var r = await factory.CreateClient().GetAsync("/api/yok");
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }
}
