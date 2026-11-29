using CostApp.Domain.Catalog;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace CostApp.Infrastructure.Persistence.Configurations;

internal sealed class IngredientConfiguration : IEntityTypeConfiguration<Ingredient>
{
    public void Configure(EntityTypeBuilder<Ingredient> b)
    {
        b.Root("Ingredients");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.Group).HasColumnName("GroupName").HasMaxLength(100).IsRequired();
        b.Property(x => x.Unit).HasMaxLength(20).IsRequired();
        b.Property(x => x.VatPct).HasPrecision(9, 4);
        b.Property(x => x.WastePct).HasPrecision(9, 4);
        b.Property(x => x.Supplier).HasMaxLength(200);
        b.Property(x => x.Allergens).HasJsonConversion();
        b.Property(x => x.Nutrition).HasJsonConversion();
        b.Property(x => x.Barcodes).HasJsonConversion();
        b.Property(x => x.PriceHistory).HasJsonConversion();
        b.HasIndex(x => x.Name);
    }
}

internal sealed class SubRecipeConfiguration : IEntityTypeConfiguration<SubRecipe>
{
    public void Configure(EntityTypeBuilder<SubRecipe> b)
    {
        b.Root("SubRecipes");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.YieldUnit).HasMaxLength(20).IsRequired();
        b.Property(x => x.ImageUrl).HasMaxLength(1000);
        b.Property(x => x.Card).HasJsonConversion();
        b.Property(x => x.Lines).HasJsonConversion();
    }
}

internal sealed class ProductConfiguration : IEntityTypeConfiguration<Product>
{
    public void Configure(EntityTypeBuilder<Product> b)
    {
        b.Root("Products");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.ImageUrl).HasMaxLength(1000);
        b.Property(x => x.Card).HasJsonConversion();
        b.Property(x => x.Lines).HasJsonConversion();
    }
}

internal sealed class ToppingConfiguration : IEntityTypeConfiguration<Topping>
{
    public void Configure(EntityTypeBuilder<Topping> b)
    {
        b.Root("Toppings");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.Price).HasPrecision(19, 4);
        b.Property(x => x.Lines).HasJsonConversion();
        b.Ignore(x => x.Line);
    }
}

internal sealed class MenuConfiguration : IEntityTypeConfiguration<Menu>
{
    public void Configure(EntityTypeBuilder<Menu> b)
    {
        b.Root("Menus");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.Categories).HasJsonConversion();
        b.Ignore(x => x.AllItems);
    }
}

internal sealed class SupplierConfiguration : IEntityTypeConfiguration<Supplier>
{
    public void Configure(EntityTypeBuilder<Supplier> b)
    {
        b.Root("Suppliers");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.Phone).HasMaxLength(50);
    }
}

internal sealed class SupplierItemConfiguration : IEntityTypeConfiguration<SupplierItem>
{
    public void Configure(EntityTypeBuilder<SupplierItem> b)
    {
        b.Root("SupplierItems");
        b.Property(x => x.Name).HasMaxLength(300).IsRequired();
        b.Property(x => x.IngredientId).HasMaxLength(64);
        b.Property(x => x.Prices).HasJsonConversion();
    }
}

internal sealed class ScenarioConfiguration : IEntityTypeConfiguration<Scenario>
{
    public void Configure(EntityTypeBuilder<Scenario> b)
    {
        b.Root("Scenarios");
        b.Property(x => x.Name).HasMaxLength(200).IsRequired();
        b.Property(x => x.ChangesJson).IsRequired();
    }
}
