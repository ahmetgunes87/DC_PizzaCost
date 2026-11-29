using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Organization;

/// <summary>Şube: stok, satış, sayım, sipariş ve fatura şubeye aittir. Reçeteler ve hammaddeler ortaktır.</summary>
public sealed class Branch : AggregateRoot<string>
{
    public const string MainId = "main";

    public string Name { get; private set; } = "";
    public string? MenuId { get; private set; }
    public string? Address { get; private set; }
    public bool Active { get; private set; } = true;
    public int SortOrder { get; private set; }
    public DateTime CreatedAt { get; private set; }

    private Branch() { }

    public static Branch Create(string id, string name, string? menuId, string? address, int sortOrder, DateTime now)
    {
        var b = new Branch { Id = Guard.Required(id, "Şube kimliği gerekli", 64), CreatedAt = now };
        b.Update(name, menuId, address, active: true, sortOrder);
        return b;
    }

    public static Branch CreateMain(DateTime now) => Create(MainId, "Merkez", null, null, 0, now);

    public bool IsMain => Id == MainId;

    public void Update(string name, string? menuId, string? address, bool active, int sortOrder)
    {
        if (IsMain && !active) throw new DomainException("Ana şube pasif yapılamaz");
        Name = Guard.Required(name, "Şube adı gerekli");
        MenuId = Guard.Optional(menuId, 64);
        Address = Guard.Optional(address, 500);
        Active = active;
        SortOrder = sortOrder;
    }

    /// <summary>Bağlı menü silinince şubeden kaldırılır.</summary>
    public void DetachMenu(string menuId)
    {
        if (MenuId == menuId) MenuId = null;
    }

    public void EnsureDeletable()
    {
        if (IsMain) throw new DomainException("Ana şube silinemez");
    }
}
