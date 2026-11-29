using CostApp.Application.Abstractions;
using CostApp.Application.Data;
using CostApp.Domain.Abstractions;
using CostApp.Domain.Organization;
using Microsoft.EntityFrameworkCore;

namespace CostApp.Application.Organization;

public sealed record BranchDto(string Id, string Name, string? MenuId, string Address, bool Active, int SortOrder);

/// <summary>Şubeye bağlı kayıt sayısı (stok, satış …); kaydı olan şube silinemez, pasif yapılır. 2. aşama modülleri uygular.</summary>
public interface IBranchUsage
{
    Task<int> CountAsync(string branchId, CancellationToken ct);
}

public sealed class BranchService(IAppDbContext db, IAppCache cache, IClock clock, IEnumerable<IBranchUsage> usages)
{
    private const string Key = "branches";

    public Task<List<BranchDto>> ListAsync(CancellationToken ct = default) =>
        cache.GetOrSetAsync(Key, async c => (await db.Branches.AsNoTracking().OrderBy(b => b.SortOrder).ThenBy(b => b.Name).ToListAsync(c))
            .Select(b => new BranchDto(b.Id, b.Name, b.MenuId, b.Address ?? "", b.Active, b.SortOrder)).ToList(), TimeSpan.FromMinutes(30), ct: ct);

    public sealed record SaveBranch(string? Name, string? MenuId, string? Address, bool? Active, int? SortOrder);

    public async Task<BranchDto> SaveAsync(string? id, SaveBranch body, CancellationToken ct)
    {
        var b = id is null ? null : await db.Branches.FindAsync([id], ct);
        if (b is null)
        {
            b = Branch.Create(id ?? Guid.NewGuid().ToString(), body.Name ?? "", body.MenuId, body.Address, body.SortOrder ?? 0, clock.UtcNow);
            if (body.Active == false) b.Update(b.Name, b.MenuId, b.Address, false, b.SortOrder);
            db.Branches.Add(b);
        }
        else b.Update(body.Name ?? "", body.MenuId, body.Address, body.Active != false, body.SortOrder ?? 0);
        await db.SaveChangesAsync(ct);
        await Invalidate(ct);
        return (await ListAsync(ct)).First(x => x.Id == b.Id);
    }

    /// <summary>Yalnızca hiç kaydı olmayan şube silinebilir; kaydı olan pasif yapılır.</summary>
    public async Task DeleteAsync(string id, CancellationToken ct)
    {
        var b = await db.Branches.FindAsync([id], ct) ?? throw new NotFoundException("Şube bulunamadı");
        b.EnsureDeletable();
        foreach (var u in usages)
            if (await u.CountAsync(id, ct) > 0) throw new DomainException("Bu şubenin kayıtları var; silmek yerine pasif yapın");
        db.Branches.Remove(b);
        await db.SaveChangesAsync(ct);
        await Invalidate(ct);
    }

    private async Task Invalidate(CancellationToken ct)
    {
        await cache.RemoveAsync(Key, ct);
        await cache.RemoveByTagAsync(AppDataService.Tag, ct);
    }
}
