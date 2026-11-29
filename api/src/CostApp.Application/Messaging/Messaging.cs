namespace CostApp.Application.Messaging;

/// <summary>Durumu değiştiren istek.</summary>
public interface ICommand<TResult>;

/// <summary>Yalnızca okuyan istek.</summary>
public interface IQuery<TResult>;

public interface ICommandHandler<in TCommand, TResult> where TCommand : ICommand<TResult>
{
    Task<TResult> Handle(TCommand command, CancellationToken ct);
}

public interface IQueryHandler<in TQuery, TResult> where TQuery : IQuery<TResult>
{
    Task<TResult> Handle(TQuery query, CancellationToken ct);
}

/// <summary>Sonuç döndürmeyen komutlar için.</summary>
public readonly record struct Unit
{
    public static readonly Unit Value;
}

/// <summary>İsteği ilgili işleyiciye yönlendirir (MediatR yerine hafif dağıtıcı).</summary>
public interface IDispatcher
{
    Task<TResult> Send<TResult>(ICommand<TResult> command, CancellationToken ct = default);
    Task<TResult> Query<TResult>(IQuery<TResult> query, CancellationToken ct = default);
}
