using CostApp.Application.Abstractions;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Media;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Data;

/// <summary>Reçete fotoğrafları: tarayıcıda küçültülüp base64 gelir, veritabanında saklanır.</summary>
public sealed class ImageService(IAppDbContext db, ICurrentUser user, IClock clock)
{
    public static readonly IReadOnlySet<string> Types = new HashSet<string> { "image/jpeg", "image/png", "image/webp" };
    private const int Max = 4 * 1024 * 1024;

    public sealed record Upload(string? MimeType, string? Data, int? Width, int? Height);

    public async Task<object> SaveAsync(Upload u, CancellationToken ct)
    {
        if (u.MimeType is null || !Types.Contains(u.MimeType)) throw new DomainException("Yalnızca JPG, PNG veya WEBP yüklenebilir");
        byte[] buf;
        try { buf = Convert.FromBase64String(u.Data ?? ""); } catch (FormatException) { buf = []; }
        if (buf.Length == 0) throw new DomainException("Görsel boş");
        if (buf.Length > Max) throw new PayloadTooLargeException("Görsel en çok 4 MB olabilir");
        // dosya imzası türle uyuşmalı (yanlış etiketlenmiş dosyaları reddet)
        var ok = u.MimeType switch
        {
            "image/jpeg" => buf.Length > 2 && buf[0] == 0xff && buf[1] == 0xd8,
            "image/png" => buf.Length > 4 && buf[0] == 0x89 && buf[1] == 0x50 && buf[2] == 0x4e && buf[3] == 0x47,
            _ => buf.Length > 12 && System.Text.Encoding.Latin1.GetString(buf, 0, 4) == "RIFF" && System.Text.Encoding.Latin1.GetString(buf, 8, 4) == "WEBP",
        };
        if (!ok) throw new DomainException("Dosya içeriği görsel türüyle uyuşmuyor");
        var id = Guid.NewGuid().ToString();
        db.Images.Add(Image.Create(id, u.MimeType, buf, u.Width, u.Height, user.DisplayName, clock.UtcNow));
        await db.SaveChangesAsync(ct);
        return new { id, url = $"/api/images/{id}" };
    }

    public async Task<Image> GetAsync(string id, CancellationToken ct)
    {
        if (!Guid.TryParse(id, out _)) throw new NotFoundException("Görsel bulunamadı");
        return await db.Images.AsNoTracking().FirstOrDefaultAsync(i => i.Id == id, ct) ?? throw new NotFoundException("Görsel bulunamadı");
    }
}
