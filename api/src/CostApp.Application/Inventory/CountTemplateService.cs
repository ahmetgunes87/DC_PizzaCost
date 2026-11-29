using System.Text.Json;
using CostApp.Application.Abstractions;
using CostApp.Application.Common;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Inventory;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Inventory;

/// <summary>Sayım şablonları (şube bazında).</summary>
public sealed class CountTemplateService(IAppDbContext db, ICurrentBranch branch, ICurrentUser user, IClock clock)
{
    public async Task<List<object>> ListAsync(CancellationToken ct) =>
        [.. (await db.CountTemplates.AsNoTracking().OrderBy(t => t.SortOrder).ThenBy(t => t.Name).ToListAsync(ct)).Select(ToDto)];

    private static object ToDto(CountTemplate x) => new
    {
        id = x.Id, name = x.Name, items = x.Items.Select(i => i.Section is null ? (object)new { ingredientId = i.IngredientId } : new { ingredientId = i.IngredientId, section = i.Section }),
        sortOrder = x.SortOrder, updatedBy = x.UpdatedBy ?? "", updatedAt = Input.Iso(x.UpdatedAt),
    };

    public async Task<object> SaveAsync(string? id, JsonElement body, CancellationToken ct)
    {
        var items = body.Prop("items") is { ValueKind: JsonValueKind.Array } a
            ? a.EnumerateArray().Where(x => x.Text("ingredientId") is not null).Select(x => new CountTemplateItem(x.Text("ingredientId")!, x.Text("section"))).ToList()
            : null;
        if (string.IsNullOrWhiteSpace(body.Text("name"))) throw new DomainException("Şablon adı gerekli");
        if (items is null || items.Count == 0) throw new DomainException("Şablonda en az bir hammadde olmalı");
        var tid = id ?? Guid.NewGuid().ToString();
        var t = await db.CountTemplates.FirstOrDefaultAsync(x => x.Id == tid, ct);
        if (t is null)
        {
            // aynı kimlikte başka şubenin şablonu varsa üzerine yazılmaz
            if (await db.CountTemplates.IgnoreQueryFilters().AnyAsync(x => x.Id == tid, ct)) throw new NotFoundException("Şablon bulunamadı");
            db.CountTemplates.Add(t = CountTemplate.Create(tid, branch.Id));
        }
        t.Update(body.Text("name"), items, (int)(body.Number("sortOrder") ?? 0), Input.Str(user.DisplayName, 200), clock.UtcNow);
        await db.SaveChangesAsync(ct);
        return ToDto(t);
    }

    public async Task DeleteAsync(string id, CancellationToken ct)
    {
        if (await db.CountTemplates.Where(t => t.Id == id).ExecuteDeleteAsync(ct) == 0) throw new NotFoundException("Şablon bulunamadı");
    }
}
