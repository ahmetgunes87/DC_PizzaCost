using System.Collections;
using System.Reflection;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;

namespace CostApp.Infrastructure.Persistence;

#pragma warning disable EF1001 // MigrationsAssembly EF'nin iç API'si; yalnızca migration nesnesi oluşturmayı genişletiyoruz

/// <summary>
/// Migration'lar varsayılan önekle (<see cref="DatabaseOptions.DesignPrefix"/>) üretilir. Ayarda başka önek verilmişse
/// tablo, indeks ve kısıt adları çalıştırılırken o öneke çevrilir; böylece aynı veritabanında birden çok kurulum
/// (ör. deneme ve canlı) ya da başka uygulamaların tabloları çakışmaz.
/// </summary>
internal sealed class PrefixedMigrationsAssembly(
    ICurrentDbContext currentContext,
    IDbContextOptions options,
    IMigrationsIdGenerator idGenerator,
    IDiagnosticsLogger<DbLoggerCategory.Migrations> logger)
    : Microsoft.EntityFrameworkCore.Migrations.Internal.MigrationsAssembly(currentContext, options, idGenerator, logger)
{
    private readonly string _prefix = ((CostAppDbContext)currentContext.Context).TablePrefix;

    public override Migration CreateMigration(TypeInfo migrationClass, string activeProvider)
    {
        var migration = base.CreateMigration(migrationClass, activeProvider);
        if (_prefix == DatabaseOptions.DesignPrefix) return migration;
        var rename = new Regex($"(^|_){Regex.Escape(DatabaseOptions.DesignPrefix)}");
        foreach (var op in migration.UpOperations.Concat(migration.DownOperations)) Rewrite(op, rename, new HashSet<object>(ReferenceEqualityComparer.Instance));
        return migration;
    }

    private static readonly HashSet<string> NameProperties = ["Name", "Table", "PrincipalTable", "NewName"];

    private void Rewrite(object node, Regex rename, HashSet<object> seen)
    {
        if (!seen.Add(node)) return;
        foreach (var p in node.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (p.GetIndexParameters().Length > 0) continue;
            if (p.PropertyType == typeof(string) && NameProperties.Contains(p.Name) && p.CanWrite)
            {
                if (p.GetValue(node) is string s) p.SetValue(node, rename.Replace(s, m => m.Groups[1].Value + _prefix));
            }
            else if (typeof(MigrationOperation).IsAssignableFrom(p.PropertyType) || p.PropertyType.Name.EndsWith("Operation", StringComparison.Ordinal))
            {
                if (p.GetValue(node) is { } child) Rewrite(child, rename, seen);
            }
            else if (typeof(IEnumerable).IsAssignableFrom(p.PropertyType) && p.PropertyType != typeof(string) && p.Name != "Annotations")
            {
                if (p.GetValue(node) is IEnumerable list)
                    foreach (var item in list.OfType<MigrationOperation>()) Rewrite(item, rename, seen);
            }
        }
    }
}
