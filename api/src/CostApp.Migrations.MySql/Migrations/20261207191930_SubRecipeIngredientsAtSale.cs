using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CostApp.Migrations.MySql.Migrations
{
    /// <inheritdoc />
    public partial class SubRecipeIngredientsAtSale : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IngredientsAtSale",
                table: "cost_SubRecipes",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "IngredientsAtSale",
                table: "cost_SubRecipes");
        }
    }
}
