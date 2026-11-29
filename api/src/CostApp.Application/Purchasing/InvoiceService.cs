using System.Text.Json;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using CostApp.Domain.Purchasing;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Purchasing;

/// <summary>Faturalar: arşiv (dosya veritabanında), mal girişi, satır eşleştirme hafızası, PDF sütun şablonları.</summary>
public sealed class InvoiceService(IAppDbContext db, ICurrentBranch branch, ICurrentUser user, IClock clock)
{
    public async Task<List<object>> MappingsAsync(CancellationToken ct) =>
        [.. (await db.InvoiceMappings.AsNoTracking().ToListAsync(ct)).Select(x => (object)new { key = x.Id, name = x.Name, ingredientId = x.IngredientId, factor = x.Factor, ignored = x.Ignored })];

    public async Task<List<object>> PdfTemplatesAsync(CancellationToken ct) =>
        [.. (await db.InvoicePdfTemplates.AsNoTracking().ToListAsync(ct)).Select(x => (object)new { key = x.Id, name = x.Name ?? "", headers = x.Headers, updatedBy = x.UpdatedBy ?? "" })];

    public async Task<object> SavePdfTemplateAsync(JsonElement body, CancellationToken ct)
    {
        var key = Input.Str(body.Text("key"), 120) ?? throw new DomainException("Tedarikçi anahtarı gerekli");
        var headers = body.Prop("headers") is { ValueKind: JsonValueKind.Array } h ? h.EnumerateArray().Select(x => new PdfColumn(x.Text("text"), x.Text("field"))).ToList() : null;
        var t = await db.InvoicePdfTemplates.FindAsync([key], ct);
        if (t is null) db.InvoicePdfTemplates.Add(t = InvoicePdfTemplate.Create(key));
        t.Update(body.Text("name"), headers, Input.Str(user.DisplayName, 200), clock.UtcNow);
        await db.SaveChangesAsync(ct);
        return new { key, name = t.Name ?? "", headers = t.Headers };
    }

    public async Task DeletePdfTemplateAsync(string key, CancellationToken ct) => await db.InvoicePdfTemplates.Where(t => t.Id == key).ExecuteDeleteAsync(ct);

    public async Task<List<object>> ListAsync(int? limit, CancellationToken ct)
    {
        var list = await db.Invoices.AsNoTracking().OrderByDescending(i => i.InvoiceDate).ThenByDescending(i => i.CreatedAt).Take(Input.Limit(limit, 100, 500))
            .Select(i => new { i.Id, i.InvoiceNo, i.InvoiceDate, i.SupplierName, i.Subtotal, i.Total, i.FileName, i.MimeType, i.Source, i.CreatedBy, i.CreatedAt, Size = i.FileData == null ? 0 : i.FileData.Length })
            .ToListAsync(ct);
        var ids = list.Select(i => i.Id).ToList();
        var moves = (await db.StockMovements.IgnoreQueryFilters().AsNoTracking().Where(m => ids.Contains(m.InvoiceId!)).Select(m => m.InvoiceId).ToListAsync(ct))
            .GroupBy(x => x!).ToDictionary(g => g.Key, g => g.Count());
        return [.. list.Select(x => (object)new
        {
            id = x.Id, invoiceNo = x.InvoiceNo ?? "", date = Input.Iso(x.InvoiceDate), supplierName = x.SupplierName ?? "", subtotal = x.Subtotal, total = x.Total,
            fileName = x.FileName ?? "", mimeType = x.MimeType ?? "", size = x.Size, source = x.Source, createdBy = x.CreatedBy ?? "", createdAt = Input.Iso(x.CreatedAt),
            movements = moves.GetValueOrDefault(x.Id),
        })];
    }

    /// <summary>Aynı tedarikçiden aynı numaralı fatura daha önce işlendi mi.</summary>
    public async Task<object?> FindAsync(string? no, string? supplier, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(no)) return null;
        var s = supplier ?? "";
        var x = await db.Invoices.AsNoTracking().FirstOrDefaultAsync(i => i.InvoiceNo == no && (i.SupplierName ?? "") == s, ct);
        return x is null ? null : new { id = x.Id, date = Input.Iso(x.InvoiceDate), createdAt = Input.Iso(x.CreatedAt), createdBy = x.CreatedBy ?? "" };
    }

    public async Task<Invoice> FileAsync(string id, CancellationToken ct)
    {
        var x = await db.Invoices.AsNoTracking().FirstOrDefaultAsync(i => i.Id == id, ct);
        return x?.FileData is null ? throw new NotFoundException("Fatura dosyası yok") : x;
    }

    /// <summary>Faturayı arşivler ve eşleşen satırları mal girişi yapar (tek işlem).</summary>
    public sealed record InvoiceSaved(string Id, int Movements);

    public async Task<InvoiceSaved> SaveAsync(JsonElement b, CancellationToken ct)
    {
        var d = Input.Date(b.Text("date"));
        var lines = b.Array("lines").Where(l => !string.IsNullOrEmpty(l.Text("ingredientId")) && l.Number("baseQty") is > 0).ToList();
        if (lines.Count == 0) throw new DomainException("Stoğa girecek eşleşmiş satır yok");
        byte[]? buf = null;
        if (b.Prop("file") is { ValueKind: JsonValueKind.Object } f && f.Text("data") is { Length: > 0 } data)
        {
            try { buf = Convert.FromBase64String(data); } catch (FormatException) { throw new DomainException("Dosya okunamadı"); }
            if (buf.Length > Invoice.MaxFile) throw new PayloadTooLargeException("Dosya en çok 15 MB olabilir");
        }
        var no = Input.Str(b.Text("invoiceNo"), 100);
        return await db.InTransactionAsync(async c =>
        {
            if (no is not null && !b.Flag("force") && await db.Invoices.AnyAsync(i => i.InvoiceNo == no && (i.SupplierName ?? "") == (b.Text("supplierName") ?? ""), c))
                throw new ConflictException($"Bu fatura ({b.Text("invoiceNo")}) daha önce işlenmiş");
            var ings = (await db.Ingredients.Select(i => i.Id).ToListAsync(c)).ToHashSet();
            var id = Guid.NewGuid().ToString();
            var file = b.Prop("file");
            var allLines = b.Prop("lines") is { ValueKind: JsonValueKind.Array } al ? al.GetRawText() : "[]";
            db.Invoices.Add(Invoice.Create(id, branch.Id, no, d, b.Text("supplierId"), b.Text("supplierName"), b.Number("subtotal"), b.Number("total"),
                file?.Text("name"), file?.Text("mimeType"), buf, b.Text("source"), allLines, user.DisplayName, clock.UtcNow));
            var note = $"Fatura {b.Text("invoiceNo") ?? ""}{(string.IsNullOrEmpty(b.Text("supplierName")) ? "" : $" · {b.Text("supplierName")}")}".Trim();
            var now = clock.UtcNow;
            foreach (var l in lines)
            {
                var ing = l.Text("ingredientId")!;
                if (!ings.Contains(ing)) throw new DomainException($"Hammadde bulunamadı: {l.Text("name")}");
                db.StockMovements.Add(StockMovement.Received(Guid.NewGuid().ToString(), branch.Id, d, ing, l.Number("baseQty")!.Value, l.Number("packagePrice"), note,
                    Input.Str(b.Text("supplierId"), 64), id, no, d, now));
            }
            await SaveMappingsCore(b.Array("mappings"), c);
            await db.SaveChangesAsync(c);
            return new InvoiceSaved(id, lines.Count);
        }, ct);
    }

    private async Task SaveMappingsCore(IEnumerable<JsonElement> list, CancellationToken ct)
    {
        foreach (var m in list.Take(2000))
        {
            var key = Input.Str(m.Text("key"), 200);
            if (key is null) continue;
            var row = await db.InvoiceMappings.FindAsync([key], ct);
            if (row is null) db.InvoiceMappings.Add(row = InvoiceMapping.Create(key));
            row.Update(m.Text("name"), m.Text("ingredientId"), m.Number("factor"), m.Flag("ignored"), clock.UtcNow);
        }
    }

    /// <summary>Faturayı ve ondan oluşan stok girişlerini siler.</summary>
    public async Task<int> DeleteAsync(string id, CancellationToken ct)
    {
        var inv = await db.Invoices.FirstOrDefaultAsync(i => i.Id == id, ct) ?? throw new NotFoundException("Fatura bulunamadı");
        return await db.InTransactionAsync(async c =>
        {
            var n = await db.StockMovements.IgnoreQueryFilters().Where(m => m.InvoiceId == id).ExecuteDeleteAsync(c);
            db.Invoices.Remove(inv);
            await db.SaveChangesAsync(c);
            return n;
        }, ct);
    }
}
