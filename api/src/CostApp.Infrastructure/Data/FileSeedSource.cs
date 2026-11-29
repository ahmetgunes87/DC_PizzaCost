using System.Text.Json;
using CostApp.Application.Data;
using CostApp.Domain.Abstractions;

namespace CostApp.Infrastructure.Data;

/// <summary>Excel'den aktarılmış başlangıç verisi; uygulamayla birlikte seed.json olarak dağıtılır.</summary>
internal sealed class FileSeedSource(string path) : ISeedSource
{
    public JsonDocument Read() => File.Exists(path)
        ? JsonDocument.Parse(File.ReadAllText(path))
        : throw new NotFoundException("Başlangıç verisi (seed.json) bulunamadı");
}
