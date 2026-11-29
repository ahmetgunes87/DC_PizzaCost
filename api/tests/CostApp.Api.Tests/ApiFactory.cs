using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;

namespace CostApp.Api.Tests;

/// <summary>Uygulamayı bellek içi SQLite ile ayağa kaldırır (her fabrika kendi veritabanını kullanır).</summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{
    private readonly SqliteConnection _keepAlive;
    private readonly string _cs = $"Data Source=file:costapp-{Guid.NewGuid():N}?mode=memory&cache=shared";

    public ApiFactory()
    {
        _keepAlive = new SqliteConnection(_cs);
        _keepAlive.Open();
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("Database:Provider", "Sqlite");
        builder.UseSetting("Database:ConnectionString", _cs);
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing) _keepAlive.Dispose();
    }
}
