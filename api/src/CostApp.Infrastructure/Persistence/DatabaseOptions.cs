namespace CostApp.Infrastructure.Persistence;

public enum DatabaseProvider { MySql, SqlServer, PostgreSql, Sqlite }

/// <summary>appsettings "Database" bölümü.</summary>
public sealed class DatabaseOptions
{
    public const string Section = "Database";

    public DatabaseProvider Provider { get; set; } = DatabaseProvider.MySql;

    public string ConnectionString { get; set; } = "";

    /// <summary>Migration'ların üretildiği önek; başka önek verilirse çalışırken ona çevrilir.</summary>
    public const string DesignPrefix = "cost_";

    /// <summary>Tablo adı öneki (paylaşımlı veritabanında diğer tablolarla karışmasın).</summary>
    public string TablePrefix { get; set; } = DesignPrefix;

    public string MigrationsHistoryTable => $"{TablePrefix}EFMigrationsHistory";

    /// <summary>Açılışta bekleyen migration'ları uygula.</summary>
    public bool AutoMigrate { get; set; } = true;

    public string MigrationsAssembly => $"CostApp.Migrations.{Provider}";
}
