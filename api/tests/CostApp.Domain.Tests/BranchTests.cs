using CostApp.Domain.Abstractions;
using CostApp.Domain.Organization;

namespace CostApp.Domain.Tests;

public class BranchTests
{
    [Fact]
    public void Ana_sube_pasif_yapilamaz_ve_silinemez()
    {
        var main = Branch.CreateMain(DateTime.UtcNow);
        Assert.Throws<DomainException>(() => main.Update("Merkez", null, null, active: false, 0));
        Assert.Throws<DomainException>(main.EnsureDeletable);
    }

    [Fact]
    public void Sube_adi_bos_olamaz_ve_kirpilir()
    {
        Assert.Throws<DomainException>(() => Branch.Create("b1", "  ", null, null, 1, DateTime.UtcNow));
        var b = Branch.Create("b1", "  Beykoz  ", "m1", null, 1, DateTime.UtcNow);
        Assert.Equal("Beykoz", b.Name);
        b.DetachMenu("m1");
        Assert.Null(b.MenuId);
    }
}
