using System.Text.RegularExpressions;
using CostApp.Domain.Abstractions;

namespace CostApp.Domain.Planning;

/// <summary>Aylık hedef (şube + ay): ciro, food cost %, satın alma bütçesi.</summary>
public sealed partial class Budget : IBranchScoped
{
    public string BranchId { get; private set; } = "";
    /// <summary>YYYY-AA</summary>
    public string Month { get; private set; } = "";
    public decimal? Revenue { get; private set; }
    public decimal? FoodCostPct { get; private set; }
    public decimal? Purchases { get; private set; }
    public DateTime UpdatedAt { get; private set; }

    private Budget() { }

    public static bool IsMonth(string? m) => m is not null && MonthRe().IsMatch(m);

    public static Budget Create(string branch, string month)
    {
        if (!IsMonth(month)) throw new DomainException("Ay YYYY-AA biçiminde olmalı");
        return new Budget { BranchId = branch, Month = month };
    }

    public void Set(decimal? revenue, decimal? foodCostPct, decimal? purchases, DateTime now)
    {
        if (foodCostPct is > 100) throw new DomainException("Food cost hedefi %0–100 arasında olmalı");
        Revenue = Pos(revenue);
        FoodCostPct = Pos(foodCostPct);
        Purchases = Pos(purchases);
        UpdatedAt = now;
    }

    private static decimal? Pos(decimal? v) => v is null or < 0 ? null : v;

    [GeneratedRegex(@"^\d{4}-(0[1-9]|1[0-2])$")] private static partial Regex MonthRe();
}
