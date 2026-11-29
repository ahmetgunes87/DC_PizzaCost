using CostApp.Domain.Assistant;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace CostApp.Infrastructure.Persistence.Configurations;

internal sealed class AssistantReportConfiguration : IEntityTypeConfiguration<AssistantReport>
{
    public void Configure(EntityTypeBuilder<AssistantReport> b)
    {
        b.ToTable("AssistantReports");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedOnAdd();
        b.Property(x => x.BranchId).HasMaxLength(64).IsRequired();
        b.Property(x => x.Text).IsRequired();
        b.Property(x => x.CreatedBy).HasMaxLength(200);
        b.HasIndex(x => new { x.BranchId, x.At });
    }
}
