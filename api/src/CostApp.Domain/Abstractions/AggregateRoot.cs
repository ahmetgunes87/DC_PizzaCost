namespace CostApp.Domain.Abstractions;

/// <summary>
/// Tutarlılık sınırı. Dışarıdan yalnızca kök üzerinden değiştirilir; <see cref="Version"/> eşzamanlı düzenlemede
/// çakışmayı yakalar (iyimser kilit), olaylar kayıttan sonra yayımlanır.
/// </summary>
public abstract class AggregateRoot<TId> : Entity<TId>, IAggregateRoot where TId : notnull
{
    private readonly List<IDomainEvent> _events = [];

    public int Version { get; private set; }

    /// <summary>Son değiştiren (eşzamanlı düzenleme uyarısında gösterilir).</summary>
    public string? LastModifiedBy { get; private set; }
    public DateTime? LastModifiedAt { get; private set; }

    public void Stamp(string? by, DateTime at)
    {
        LastModifiedBy = by;
        LastModifiedAt = at;
    }

    public IReadOnlyList<IDomainEvent> DomainEvents => _events;

    protected void Raise(IDomainEvent e) => _events.Add(e);

    public void ClearDomainEvents() => _events.Clear();

    string IAggregateRoot.Key => Id.ToString()!;

    /// <summary>Kayıt öncesi altyapı tarafından çağrılır.</summary>
    public void IncrementVersion() => Version++;
}

public interface IAggregateRoot
{
    /// <summary>Kimliğin metin hali.</summary>
    string Key { get; }
    int Version { get; }
    IReadOnlyList<IDomainEvent> DomainEvents { get; }
    void ClearDomainEvents();
    void IncrementVersion();
    string? LastModifiedBy { get; }
    DateTime? LastModifiedAt { get; }
    void Stamp(string? by, DateTime at);
}
