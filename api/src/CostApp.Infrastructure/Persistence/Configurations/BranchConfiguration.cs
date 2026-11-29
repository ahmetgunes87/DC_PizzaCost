using CostApp.Domain.Organization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace CostApp.Infrastructure.Persistence.Configurations;

internal sealed class BranchConfiguration : IEntityTypeConfiguration<Branch>
{
    public void Configure(EntityTypeBuilder<Branch> b)
    {
        b.Root("Branches");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.MenuId).HasMaxLength(64);
        b.Property(x => x.Address).HasMaxLength(500);
    }
}
