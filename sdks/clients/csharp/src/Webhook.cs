using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Nexgile.Runtime;

/// <summary>Is a call from the Runtime? (docs/agents/programs.md, in the form of https://www.standardwebhooks.com)</summary>
public static partial class Webhook
{
    [GeneratedRegex("^[A-Za-z0-9._:~+/=@-]{1,255}\\.[0-9]{1,11}\\.$")] private static partial Regex Before();

    /// <summary>The same with one secret.</summary>
    public static JsonElement Check(ReadOnlySpan<byte> body, Func<string, string?> header, string secret) => Check(body, header, [secret]);

    /// <summary>
    /// What the Runtime says with a call, when it is from the Runtime and not older than five minutes. The same call can come twice: keep its
    /// <c>webhook-id</c> for a day, and do nothing a second time.
    /// </summary>
    /// <param name="body">The bytes as they came.</param>
    /// <param name="header">Gives a header by its name, whether it is written with small letters or not: <c>name => request.Headers[name]</c>.</param>
    /// <param name="secrets">One, or two while one takes the place of the other.</param>
    /// <param name="now">Without it, the time of now.</param>
    public static JsonElement Check(ReadOnlySpan<byte> body, Func<string, string?> header, IEnumerable<string> secrets, DateTimeOffset? now = null)
    {
        ArgumentNullException.ThrowIfNull(header);
        ArgumentNullException.ThrowIfNull(secrets);
        var at = header("webhook-timestamp") ?? "";
        var before = $"{header("webhook-id")}.{at}.";
        if (!Before().IsMatch(before)) throw new WrongSignatureException("This call has no signature of the Runtime.");
        var given = (header("webhook-signature") ?? "").Split(' ').Take(10).Where(one => one.StartsWith("v1,", StringComparison.Ordinal)).Select(one => Encoding.UTF8.GetBytes(one)).ToList();
        var said = (byte[])[.. Encoding.UTF8.GetBytes(before), .. body];
        var isRight = false;
        foreach (var secret in secrets)
        {
            var key = secret.StartsWith("whsec_", StringComparison.Ordinal) ? Convert.FromBase64String(secret[6..]) : Encoding.UTF8.GetBytes(secret);
            if (key.Length < 24) throw new ArgumentException("The secret of a webhook has at least 24 bytes.", nameof(secrets));
            var wanted = Encoding.UTF8.GetBytes($"v1,{Convert.ToBase64String(HMACSHA256.HashData(key, said))}");
            foreach (var one in given) isRight |= CryptographicOperations.FixedTimeEquals(one, wanted);
        }
        if (!isRight) throw new WrongSignatureException("The signature of this call is not right.");
        if (((now ?? DateTimeOffset.UtcNow) - DateTimeOffset.FromUnixTimeSeconds(long.Parse(at, CultureInfo.InvariantCulture))).Duration() > TimeSpan.FromMinutes(5)) throw new WrongSignatureException("This call is too old, so it can be a copy that somebody sends again.");
        return Json.Read(Encoding.UTF8.GetString(body));
    }
}
