namespace CostApp.Application.Abstractions;

/// <summary>Zaman kaynağı (testlerde sabitlenebilir). Tüm zamanlar UTC.</summary>
public interface IClock
{
    DateTime UtcNow { get; }
    DateOnly Today => DateOnly.FromDateTime(UtcNow);
}
