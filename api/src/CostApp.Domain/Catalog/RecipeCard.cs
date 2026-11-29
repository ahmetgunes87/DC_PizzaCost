namespace CostApp.Domain.Catalog;

/// <summary>Reçete kartı: hazırlanış adımları, süreler, servis notu, menü açıklaması (İngilizce karşılıklarıyla).</summary>
public sealed record RecipeCard(
    IReadOnlyList<RecipeStep> Steps, int? PrepMinutes, int? CookMinutes, string ServiceNote, string Description,
    string? DescriptionEn, string? NameEn)
{
    /// <summary>Boş kart null döner (kaydedilmez).</summary>
    public static RecipeCard? Create(IEnumerable<RecipeStep>? steps, decimal? prep, decimal? cook, string? serviceNote, string? description,
        string? descriptionEn, string? nameEn)
    {
        var s = (steps ?? []).Take(60).Select((x, k) => new RecipeStep(Cut(string.IsNullOrEmpty(x.Id) ? $"s{k}" : x.Id, 64)!, Cut(x.Text ?? "", 2000)!,
                string.IsNullOrEmpty(x.ImageUrl) ? null : Cut(x.ImageUrl, 1000)))
            .Where(x => !string.IsNullOrEmpty(x.Text) || x.ImageUrl is not null).ToList();
        var card = new RecipeCard(s, Minutes(prep), Minutes(cook), Cut(serviceNote ?? "", 2000)!, Cut(description ?? "", 1000)!,
            string.IsNullOrEmpty(descriptionEn) ? null : Cut(descriptionEn, 1000), string.IsNullOrEmpty(nameEn) ? null : Cut(nameEn, 200));
        var empty = s.Count == 0 && card.PrepMinutes is null && card.CookMinutes is null && card.ServiceNote.Length == 0 &&
                    card.Description.Length == 0 && card.DescriptionEn is null && card.NameEn is null;
        return empty ? null : card;
    }

    private static int? Minutes(decimal? v) => v is null or < 0 ? null : (int)Math.Round(v.Value, MidpointRounding.AwayFromZero);
    private static string? Cut(string? v, int max) => v is null ? null : v.Length > max ? v[..max] : v;
}

public sealed record RecipeStep(string Id, string? Text, string? ImageUrl);
