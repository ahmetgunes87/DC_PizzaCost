using Microsoft.Extensions.Configuration;

namespace CostApp.Infrastructure.Persistence;

/// <summary>
/// Node sürümündeki ortam değişkenleri (DB_SERVER, DB_PORT, DB_DATABASE, DB_USER, DB_PASSWORD, DB_SCHEMA) de okunur;
/// Database:ConnectionString verilmemişse bunlardan bağlantı cümlesi kurulur.
/// </summary>
public static class LegacyEnvironment
{
    public static void Apply(IConfiguration config, DatabaseOptions db)
    {
        if (string.IsNullOrWhiteSpace(db.ConnectionString))
        {
            var host = config["DB_SERVER"] ?? config["DB_HOST"];
            var database = config["DB_DATABASE"] ?? config["DB_NAME"];
            if (!string.IsNullOrWhiteSpace(host) && !string.IsNullOrWhiteSpace(database))
            {
                // "http://sunucu/" veya "sunucu:3306" biçimleri de kabul edilir
                host = host.Trim();
                var scheme = host.IndexOf("://", StringComparison.Ordinal);
                if (scheme >= 0) host = host[(scheme + 3)..];
                host = host.TrimEnd('/');
                var port = config["MYSQL_PORT"] ?? config["DB_PORT"];
                var sep = host.LastIndexOfAny([':', ',']);
                if (sep > 0) { port ??= host[(sep + 1)..]; host = host[..sep]; }
                db.ConnectionString = db.Provider switch
                {
                    DatabaseProvider.SqlServer => $"Server={host},{port ?? "1433"};Database={database};User Id={config["DB_USER"]};Password={config["DB_PASSWORD"]};TrustServerCertificate=True",
                    DatabaseProvider.PostgreSql => $"Host={host};Port={port ?? "5432"};Database={database};Username={config["DB_USER"]};Password={config["DB_PASSWORD"]}",
                    _ => $"Server={host};Port={port ?? "3306"};Database={database};Uid={config["DB_USER"]};Pwd={Quote(config["DB_PASSWORD"])};SslMode=Preferred;CharSet=utf8mb4",
                };
            }
        }
        var schema = config["DB_SCHEMA"];
        if (!string.IsNullOrWhiteSpace(schema) && config[$"{DatabaseOptions.Section}:TablePrefix"] is null) db.TablePrefix = schema + "_";
    }

    // ; veya " içeren şifreler bağlantı cümlesinde tırnaklanır
    private static string Quote(string? v) => v is null ? "" : v.IndexOfAny([';', '"', '\'', '=']) >= 0 ? $"\"{v.Replace("\"", "\"\"", StringComparison.Ordinal)}\"" : v;

    /// <summary>Günlük için bağlantı hedefi (şifresiz).</summary>
    public static string Describe(DatabaseOptions db)
    {
        var parts = db.ConnectionString.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(p => p.Split('=', 2)).Where(p => p.Length == 2)
            .ToDictionary(p => p[0].ToLowerInvariant(), p => p[1]);
        string? Get(params string[] keys) => keys.Select(k => parts.GetValueOrDefault(k)).FirstOrDefault(v => v is not null);
        return $"{db.Provider} {Get("server", "host", "data source")}:{Get("port") ?? "-"}/{Get("database", "initial catalog") ?? "-"}";
    }
}
