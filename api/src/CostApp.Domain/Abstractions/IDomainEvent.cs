namespace CostApp.Domain.Abstractions;

/// <summary>Domain'de olmuş bir şey (geçmiş zaman): ör. HammaddeFiyatıDeğişti.</summary>
public interface IDomainEvent
{
    DateTime OccurredAt { get; }
}

public abstract record DomainEvent : IDomainEvent
{
    public DateTime OccurredAt { get; init; } = DateTime.UtcNow;
}
