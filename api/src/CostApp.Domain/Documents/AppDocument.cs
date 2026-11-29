using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Documents;

/// <summary>
/// Tekil belge (JSON): ayarlar, kaynak bilgisi, menü mühendisliği satış adetleri, veri kontrol kayıtları.
/// İçeriği arayüz tanımlar; sunucu biçimi ve boyutu doğrular.
/// </summary>
public sealed class AppDocument : AggregateRoot<string>
{
    public const string Settings = "settings", Meta = "meta", Sales = "sales", ImportIssues = "importIssues";

    public string Json { get; private set; } = "{}";
    public DateTime ModifiedAt { get; private set; }

    private AppDocument() { }

    public static AppDocument Create(string key, string json, DateTime now) => new() { Id = key, Json = json, ModifiedAt = now };

    public void Replace(string json, DateTime now)
    {
        if (json.Length > 5_000_000) throw new DomainException("Belge çok büyük");
        Json = json;
        ModifiedAt = now;
    }
}
