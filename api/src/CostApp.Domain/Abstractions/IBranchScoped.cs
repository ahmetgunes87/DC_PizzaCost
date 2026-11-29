namespace CostApp.Domain.Abstractions;

/// <summary>
/// Şubeye ait kayıt (stok, satış, sipariş, fatura …). Sorgular seçili şubeye göre otomatik süzülür;
/// reçeteler, hammaddeler ve menüler ortaktır ve bu arayüzü uygulamaz.
/// </summary>
public interface IBranchScoped
{
    string BranchId { get; }
}
