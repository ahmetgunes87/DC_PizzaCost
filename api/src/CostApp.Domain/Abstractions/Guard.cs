namespace CostApp.Domain.Abstractions;

/// <summary>Domain kurallarını kısa yazmak için yardımcılar.</summary>
public static class Guard
{
    public static string Required(string? value, string message, int maxLength = 200)
    {
        var v = value?.Trim();
        if (string.IsNullOrEmpty(v)) throw new DomainException(message);
        return v.Length > maxLength ? v[..maxLength] : v;
    }

    public static string? Optional(string? value, int maxLength)
    {
        var v = value?.Trim();
        if (string.IsNullOrEmpty(v)) return null;
        return v.Length > maxLength ? v[..maxLength] : v;
    }

    public static decimal NonNegative(decimal value, string message) => value < 0 ? throw new DomainException(message) : value;
}
