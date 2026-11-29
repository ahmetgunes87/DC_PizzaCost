using CostApp.Domain.Audit;
using CostApp.Domain.Documents;
using CostApp.Domain.Media;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace CostApp.Infrastructure.Persistence.Configurations;

internal sealed class AppDocumentConfiguration : IEntityTypeConfiguration<AppDocument>
{
    public void Configure(EntityTypeBuilder<AppDocument> b)
    {
        b.Root("Documents", 40);
        b.Property(x => x.Json).IsRequired();
    }
}

internal sealed class AuditEntryConfiguration : IEntityTypeConfiguration<AuditEntry>
{
    public void Configure(EntityTypeBuilder<AuditEntry> b)
    {
        b.ToTable("AuditLog");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedOnAdd();
        b.Property(x => x.UserId).HasMaxLength(64);
        b.Property(x => x.UserName).HasMaxLength(200);
        b.Property(x => x.Action).HasMaxLength(20).IsRequired();
        b.Property(x => x.Entity).HasMaxLength(30).IsRequired();
        b.Property(x => x.EntityId).HasMaxLength(64);
        b.Property(x => x.EntityName).HasMaxLength(300);
        b.HasIndex(x => x.At);
        b.HasIndex(x => new { x.Entity, x.EntityId, x.At });
    }
}

internal sealed class HistorySnapshotConfiguration : IEntityTypeConfiguration<HistorySnapshot>
{
    public void Configure(EntityTypeBuilder<HistorySnapshot> b)
    {
        b.ToTable("EntityHistory");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedOnAdd();
        b.Property(x => x.Collection).HasMaxLength(30).IsRequired();
        b.Property(x => x.EntityId).HasMaxLength(64).IsRequired();
        b.Property(x => x.ModifiedBy).HasMaxLength(200);
        b.Property(x => x.Snapshot).IsRequired();
        b.HasIndex(x => new { x.Collection, x.EntityId, x.Version });
    }
}

internal sealed class ImageConfiguration : IEntityTypeConfiguration<Image>
{
    public void Configure(EntityTypeBuilder<Image> b)
    {
        b.ToTable("Images");
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).HasMaxLength(64);
        b.Property(x => x.MimeType).HasMaxLength(50).IsRequired();
        b.Property(x => x.Data).IsRequired();
        b.Property(x => x.CreatedBy).HasMaxLength(200);
    }
}
