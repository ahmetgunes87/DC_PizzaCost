using CostApp.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Api.Endpoints;

internal static class SystemEndpoints
{
    public static void MapSystemEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/health", async (CostAppDbContext db, CancellationToken ct) =>
        {
            await db.Database.ExecuteSqlRawAsync("SELECT 1", ct);
            return Results.Ok(new { ok = true });
        });

    }

    public static void MapSystemInfo(this RouteGroupBuilder api)
    {
        api.MapGet("/system", async (CostAppDbContext db, CancellationToken ct) =>
        {
            var conn = db.Database.GetDbConnection();
            await db.Database.OpenConnectionAsync(ct);
            try
            {
                var provider = db.Database.ProviderName switch
                {
                    { } n when n.Contains("MySql", StringComparison.OrdinalIgnoreCase) => "MySQL",
                    { } n when n.Contains("SqlServer", StringComparison.OrdinalIgnoreCase) => "SQL Server",
                    { } n when n.Contains("Npgsql", StringComparison.OrdinalIgnoreCase) => "PostgreSQL",
                    { } n when n.Contains("Sqlite", StringComparison.OrdinalIgnoreCase) => "SQLite",
                    var n => n ?? "",
                };
                return Results.Ok(new { database = conn.Database, server = $"{provider} {conn.ServerVersion}" });
            }
            finally { await db.Database.CloseConnectionAsync(); }
        });
    }
}
