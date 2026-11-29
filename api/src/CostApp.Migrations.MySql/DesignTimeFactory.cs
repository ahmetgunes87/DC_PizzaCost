using CostApp.Infrastructure;
using CostApp.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Microsoft.Extensions.Options;

namespace CostApp.Migrations.MySql;

/// <summary>`dotnet ef migrations add` için: MySQL bağlamı (bağlantı yalnızca şemayı üretmek için kullanılmaz).</summary>
public sealed class DesignTimeFactory : IDesignTimeDbContextFactory<CostAppDbContext>
{
    public CostAppDbContext CreateDbContext(string[] args)
    {
        var db = new DatabaseOptions
        {
            Provider = DatabaseProvider.MySql,
            ConnectionString = Environment.GetEnvironmentVariable("COSTAPP_DESIGN_CONNECTION")
                ?? "Server=127.0.0.1;Port=13306;Database=CostAppDotnet;Uid=root;Pwd=Root12345",
        };
        var b = new DbContextOptionsBuilder<CostAppDbContext>();
        DependencyInjection.Configure(b, db);
        return new CostAppDbContext(b.Options, Options.Create(db));
    }
}
