using CostApp.Domain.Abstractions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace CostApp.Infrastructure.Persistence.Configurations;

internal static class Common
{
    /// <summary>Aggregate kökü: metin kimlik, olaylar saklanmaz, son değiştiren bilgisi.</summary>
    public static void Root<T>(this EntityTypeBuilder<T> b, string table, int idLength = 64) where T : AggregateRoot<string>
    {
        b.ToTable(table);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasMaxLength(idLength);
        b.Ignore(x => x.DomainEvents);
        b.Property(x => x.LastModifiedBy).HasMaxLength(200);
    }
}
