using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Media;

/// <summary>Yüklenen görsel (ürün, ara reçete, logo).</summary>
public sealed class Image : Entity<string>
{
    public string MimeType { get; private set; } = "";
    public byte[] Data { get; private set; } = [];
    public int? Width { get; private set; }
    public int? Height { get; private set; }
    public string? CreatedBy { get; private set; }
    public DateTime CreatedAt { get; private set; }

    private Image() { }

    public static Image Create(string id, string mimeType, byte[] data, int? width, int? height, string? by, DateTime now) =>
        new() { Id = id, MimeType = mimeType, Data = data, Width = width, Height = height, CreatedBy = by, CreatedAt = now };
}
