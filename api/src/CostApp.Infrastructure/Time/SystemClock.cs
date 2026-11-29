using CostApp.Application.Abstractions;

namespace CostApp.Infrastructure.Time;

internal sealed class SystemClock : IClock
{
    public DateTime UtcNow => DateTime.UtcNow;
}
