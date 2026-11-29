namespace CostApp.Domain.Abstractions;

/// <summary>Aggregate kökü başına depo. Sorgular için uygulama katmanı okuma modellerini kullanır.</summary>
public interface IRepository<TAggregate, in TId> where TAggregate : AggregateRoot<TId> where TId : notnull
{
    Task<TAggregate?> FindAsync(TId id, CancellationToken ct = default);
    void Add(TAggregate aggregate);
    void Remove(TAggregate aggregate);
}

/// <summary>Bir iş biriminin tüm değişikliklerini tek işlemde kaydeder.</summary>
public interface IUnitOfWork
{
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}
