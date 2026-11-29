using System.Text.Json;
using System.Text.Json.Nodes;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;

namespace CostApp.Application.Purchasing;

/// <summary>Fatura fotoğrafı / PDF okuma (yapay zeka). e-Fatura XML ve metinli PDF tarayıcıda yapay zekasız çözülür.</summary>
public sealed class InvoiceReader(IAiClient ai)
{
    private static readonly HashSet<string> AiMime = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"];

    private static JsonObject Nul(string type, string description) => new() { ["type"] = new JsonArray(type, "null"), ["description"] = description };

    private static readonly JsonObject Schema = new()
    {
        ["type"] = "object", ["additionalProperties"] = false,
        ["required"] = new JsonArray("invoiceNo", "date", "supplierName", "supplierTaxId", "currency", "lines", "subtotal", "vatTotal", "total", "warnings"),
        ["properties"] = new JsonObject
        {
            ["invoiceNo"] = Nul("string", "Fatura / irsaliye numarası"),
            ["date"] = Nul("string", "Fatura tarihi, YYYY-MM-DD"),
            ["supplierName"] = Nul("string", "Satıcı firma adı (faturayı kesen)"),
            ["supplierTaxId"] = Nul("string", "Satıcının vergi numarası veya TCKN"),
            ["currency"] = Nul("string", "Para birimi kodu, ör. TRY"),
            ["lines"] = new JsonObject
            {
                ["type"] = "array",
                ["items"] = new JsonObject
                {
                    ["type"] = "object", ["additionalProperties"] = false,
                    ["required"] = new JsonArray("name", "quantity", "unit", "unitPrice", "discount", "vatPct", "lineTotal", "barcode"),
                    ["properties"] = new JsonObject
                    {
                        ["name"] = new JsonObject { ["type"] = "string", ["description"] = "Ürün adı, faturada yazdığı gibi" },
                        ["quantity"] = new JsonObject { ["type"] = "number", ["description"] = "Miktar" },
                        ["unit"] = Nul("string", "Birim: KG, G, LT, ML, ADET, KOLİ, PAKET vb."),
                        ["unitPrice"] = Nul("number", "KDV hariç, indirim öncesi birim fiyat"),
                        ["discount"] = Nul("number", "Satırdaki toplam indirim tutarı (₺); yoksa null"),
                        ["vatPct"] = Nul("number", "KDV oranı yüzde, ör. 1, 10, 20"),
                        ["lineTotal"] = Nul("number", "Satır tutarı: KDV hariç, indirim sonrası"),
                        ["barcode"] = Nul("string", "Satırda yazıyorsa ürün barkodu veya ürün kodu; yoksa null"),
                    },
                },
            },
            ["subtotal"] = Nul("number", "KDV hariç toplam (mal/hizmet toplamı, indirimler düşülmüş)"),
            ["vatTotal"] = Nul("number", "Toplam KDV"),
            ["total"] = Nul("number", "Ödenecek genel toplam (KDV dahil)"),
            ["warnings"] = new JsonObject { ["type"] = "array", ["items"] = new JsonObject { ["type"] = "string" }, ["description"] = "Okunamayan veya emin olunmayan yerler, Türkçe kısa notlar" },
        },
    };

    private const string Prompt = """
        Bu bir restoranın tedarikçisinden gelen alış faturası (veya irsaliyesi). Faturadaki tüm ürün satırlarını çıkar.
        - Sayılar Türkçe biçimde yazılmış olabilir (1.234,56 = 1234.56). JSON'da sayı olarak ver.
        - Fiyatlar faturada KDV dahil yazılmışsa KDV oranını kullanarak KDV hariç birim fiyata çevir ve bunu warnings'e not et.
        - Taşıma, ambalaj gibi ürün olmayan satırları da satır olarak ver; toplam / ara toplam / KDV satırlarını satır olarak verme.
        - Okunamayan bir değeri tahmin etme: null bırak ve warnings'e yaz.
        - Tarih YYYY-MM-DD biçiminde olsun.
        """;

    public async Task<JsonObject> ExtractAsync(JsonElement body, CancellationToken ct)
    {
        var mime = body.Text("mimeType") ?? "";
        var data = body.Text("data");
        if (!ai.Enabled) throw new AiException(503, "Fatura fotoğrafı/PDF okuma için yapay zeka anahtarı tanımlı değil (.env içinde ANTHROPIC_API_KEY).");
        if (!AiMime.Contains(mime)) throw new DomainException("Yapay zeka ile okunabilen türler: PDF, JPG, PNG, WEBP");
        if (string.IsNullOrEmpty(data)) throw new DomainException("Dosya boş");
        var bytes = data.Length / 4 * 3;
        var pdf = mime == "application/pdf";
        if (bytes > (pdf ? 15 * 1024 * 1024 : 5 * 1024 * 1024)) throw new PayloadTooLargeException(pdf ? "PDF en çok 15 MB olabilir" : "Görsel en çok 5 MB olabilir");
        AiContent block = pdf ? new AiPdf(data) : new AiImage(mime, data);
        var r = await ai.StructuredAsync([block, new AiText(Prompt)], Schema, new AiCallOptions("Fatura fotoğrafı/PDF okuma", "Dosya okunamadı"), ct);
        var out_ = (JsonObject)r.Value.DeepClone();
        if (out_["lines"] is not JsonArray) out_["lines"] = new JsonArray();
        out_["model"] = r.Model;
        out_["usage"] = Json.ToNode(new { input = r.Usage.Input, output = r.Usage.Output });
        return out_;
    }
}
