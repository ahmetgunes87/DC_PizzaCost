using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Purchasing;

/// <summary>Arşivlenmiş fatura (dosya dahil); eşleşen satırları mal girişi olarak stoğa girer.</summary>
public sealed class Invoice : AggregateRoot<string>, IBranchScoped
{
    public static readonly IReadOnlySet<string> Sources = new HashSet<string> { "xml", "pdf", "ai", "manual" };
    public const int MaxFile = 15 * 1024 * 1024;

    public string BranchId { get; private set; } = "";
    public string? InvoiceNo { get; private set; }
    public DateOnly InvoiceDate { get; private set; }
    public string? SupplierId { get; private set; }
    public string? SupplierName { get; private set; }
    public decimal? Subtotal { get; private set; }
    public decimal? Total { get; private set; }
    public string? FileName { get; private set; }
    public string? MimeType { get; private set; }
    public byte[]? FileData { get; private set; }
    public string Source { get; private set; } = "manual";
    /// <summary>Okunan satırlar (JSON; içeriği arayüz tanımlar).</summary>
    public string? Lines { get; private set; }
    public string? CreatedBy { get; private set; }
    public DateTime CreatedAt { get; private set; }

    private Invoice() { }

    public static Invoice Create(string id, string branch, string? invoiceNo, DateOnly date, string? supplierId, string? supplierName, decimal? subtotal,
        decimal? total, string? fileName, string? mimeType, byte[]? file, string? source, string? linesJson, string? by, DateTime now)
    {
        if (file is { Length: > MaxFile }) throw new PayloadTooLargeException("Dosya en çok 15 MB olabilir");
        return new Invoice
        {
            Id = id, BranchId = branch, InvoiceNo = Cut(invoiceNo, 100), InvoiceDate = date, SupplierId = Cut(supplierId, 64), SupplierName = Cut(supplierName, 200),
            Subtotal = subtotal, Total = total, FileName = Cut(fileName, 260), MimeType = Cut(mimeType, 100), FileData = file,
            Source = source is not null && Sources.Contains(source) ? source : "manual",
            Lines = linesJson is { Length: > 2_000_000 } ? linesJson[..2_000_000] : linesJson, CreatedBy = Cut(by, 200), CreatedAt = now,
        };
    }

    private static string? Cut(string? v, int max) => string.IsNullOrEmpty(v) ? null : v.Length > max ? v[..max] : v;
}

/// <summary>Fatura satırı adı → hammadde eşleştirme hafızası (birim çarpanıyla).</summary>
public sealed class InvoiceMapping : AggregateRoot<string>
{
    public string Name { get; private set; } = "";
    public string? IngredientId { get; private set; }
    public decimal? Factor { get; private set; }
    public bool Ignored { get; private set; }
    public DateTime UpdatedAt { get; private set; }

    private InvoiceMapping() { }

    public static InvoiceMapping Create(string key) => new() { Id = key.Length > 200 ? key[..200] : key };

    public void Update(string? name, string? ingredientId, decimal? factor, bool ignored, DateTime now)
    {
        Name = string.IsNullOrEmpty(name) ? Id : name.Length > 300 ? name[..300] : name;
        Ignored = ignored;
        IngredientId = ignored || string.IsNullOrEmpty(ingredientId) ? null : ingredientId.Length > 64 ? ingredientId[..64] : ingredientId;
        Factor = factor;
        UpdatedAt = now;
    }
}

/// <summary>Tedarikçiye özel PDF tablo sütun eşleştirmesi (yapay zekasız PDF okuma).</summary>
public sealed class InvoicePdfTemplate : AggregateRoot<string>
{
    public static readonly IReadOnlySet<string> Fields = new HashSet<string> { "name", "qty", "unit", "price", "discRate", "discAmt", "vatPct", "vatAmt", "total", "code", "seq", "ignore" };

    public string? Name { get; private set; }
    public IReadOnlyList<PdfColumn> Headers { get; private set; } = [];
    public string? UpdatedBy { get; private set; }
    public DateTime UpdatedAt { get; private set; }

    private InvoicePdfTemplate() { }

    public static InvoicePdfTemplate Create(string key) => new() { Id = key };

    public void Update(string? name, IReadOnlyList<PdfColumn>? headers, string? by, DateTime now)
    {
        if (headers is null || headers.Count == 0 || headers.Count > 40) throw new DomainException("Sütun listesi geçersiz");
        var clean = headers.Select(h => new PdfColumn((h.Text ?? "").Length > 120 ? h.Text![..120] : h.Text ?? "", Fields.Contains(h.Field ?? "") ? h.Field! : "ignore")).ToList();
        var f = clean.Select(h => h.Field).ToHashSet();
        if (!f.Contains("name") || !(f.Contains("qty") || f.Contains("total")) || !(f.Contains("price") || f.Contains("total")))
            throw new DomainException("En az ürün adı, miktar veya tutar ve fiyat veya tutar sütunu seçilmeli");
        Name = string.IsNullOrEmpty(name) ? null : name.Length > 200 ? name[..200] : name;
        Headers = clean;
        UpdatedBy = by;
        UpdatedAt = now;
    }
}

public sealed record PdfColumn(string? Text, string? Field);
