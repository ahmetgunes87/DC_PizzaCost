using System.Net;
using System.Net.Sockets;

namespace CostApp.Api.Infrastructure;

/// <summary>Veritabanına bağlanılamazsa barındırmanın dışarıya hangi adres/portlara çıkabildiğini günlüğe yazar.</summary>
internal static class NetworkCheck
{
    public static async Task LogAsync(string host, int port, ILogger log)
    {
        string ip;
        try { ip = string.Join(", ", (await Dns.GetHostAddressesAsync(host)).Select(a => a.ToString())); }
        catch (Exception e) { ip = $"çözülemedi ({e.Message})"; }
        log.LogWarning("[ağ] {Host} → {Ip}", host, ip);
        (string Host, int Port, string Label)[] targets =
        [
            (host, port, "veritabanı"), (host, 443, "veritabanı sunucusu, 443"),
            ("portquiz.net", port, $"genel internet, {port}"), ("portquiz.net", 443, "genel internet, 443"),
            ("api.anthropic.com", 443, "yapay zeka API"),
        ];
        var results = await Task.WhenAll(targets.Select(async t => (t, r: await Probe(t.Host, t.Port))));
        foreach (var (t, r) in results) log.LogWarning("[ağ] {Label,-26} {Host}:{Port} → {Result}", t.Label, t.Host, t.Port, r);
    }

    private static async Task<string> Probe(string host, int port)
    {
        using var client = new TcpClient();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(6));
        try { await client.ConnectAsync(host, port, cts.Token); return "açık"; }
        catch (OperationCanceledException) { return "zaman aşımı"; }
        catch (SocketException e) { return e.SocketErrorCode.ToString(); }
    }
}
