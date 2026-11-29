using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Assistant;

/// <summary>Asistanın ürettiği haftalık içgörü raporu (şube bazında).</summary>
public sealed class AssistantReport : Entity<long>, IBranchScoped
{
    public string BranchId { get; private set; } = "";
    public DateTime At { get; private set; }
    public string Text { get; private set; } = "";
    public string? CreatedBy { get; private set; }

    private AssistantReport() { }

    public static AssistantReport Create(string branch, string text, string? by, DateTime now) =>
        new() { BranchId = branch, Text = text, CreatedBy = by is { Length: > 200 } ? by[..200] : by, At = now };
}
