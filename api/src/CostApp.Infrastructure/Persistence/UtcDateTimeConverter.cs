using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace CostApp.Infrastructure.Persistence;

/// <summary>Veritabanındaki tarih-saatler UTC saklanır; okunurken Kind=Utc işaretlenir (JSON'da "Z" ile çıkar).</summary>
internal sealed class UtcDateTimeConverter() : ValueConverter<DateTime, DateTime>(
    v => v.Kind == DateTimeKind.Utc ? v : v.ToUniversalTime(),
    v => DateTime.SpecifyKind(v, DateTimeKind.Utc));
