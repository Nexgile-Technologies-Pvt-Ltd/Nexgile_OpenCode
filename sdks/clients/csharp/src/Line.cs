using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Runtime.CompilerServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Nexgile.Runtime;

/// <summary>How long the caller wants to wait.</summary>
internal sealed class Time(TimeSpan? limit, CancellationToken token)
{
    private readonly long _end = limit is { } given ? Environment.TickCount64 + (long)given.TotalMilliseconds : long.MaxValue;

    internal CancellationToken Token => token;

    internal TimeSpan Left => _end == long.MaxValue ? TimeSpan.MaxValue : TimeSpan.FromMilliseconds(_end - Environment.TickCount64);

    internal async Task SleepAsync(TimeSpan time)
    {
        token.ThrowIfCancellationRequested();
        if (time >= Left) throw new TookTooLongException();
        await Task.Delay(time, token).ConfigureAwait(false);
    }
}

/// <summary>What is asked. The body is bytes, or something that is written as JSON.</summary>
internal sealed record Asked(IReadOnlyDictionary<string, object?>? Query = null, object? Body = null, IReadOnlyDictionary<string, string>? Headers = null);

/// <summary>An answer whose body is not read yet. It is cut when nothing comes for a minute, or when the time of the caller is over.</summary>
internal sealed class Answer(HttpResponseMessage response, Stream body, CancellationTokenSource cut, Time time) : IDisposable
{
    /// <summary>When nothing came for so long, the line is dead. The Runtime says every 15 seconds that it is there.</summary>
    private static readonly TimeSpan Silence = TimeSpan.FromSeconds(60);

    internal int Status => (int)response.StatusCode;
    internal bool IsStream => response.Content.Headers.ContentType?.MediaType == "text/event-stream";
    internal Uri? LeadsTo => response.Headers.Location;
    internal TimeSpan? RetryAfter => response.Headers.RetryAfter is { } said ? said.Delta ?? said.Date - DateTimeOffset.UtcNow : null;

    internal static void Alive(CancellationTokenSource cut, Time time) => cut.CancelAfter(time.Left < Silence ? time.Left > TimeSpan.Zero ? time.Left : TimeSpan.Zero : Silence);

    internal async Task<byte[]> BytesAsync()
    {
        using var all = new MemoryStream();
        var piece = new byte[65_536];
        for (int length; (length = await body.ReadAsync(piece, cut.Token).ConfigureAwait(false)) > 0; Alive(cut, time)) all.Write(piece, 0, length);
        return all.ToArray();
    }

    /// <summary>The answer of a route that has none: in JSON a null, which can be looked at like any other value.</summary>
    internal static T Nothing<T>() => typeof(T) == typeof(JsonElement) ? (T)(object)Json.Of(null) : default!;

    internal async Task<T> JsonAsync<T>()
    {
        if (Status == 204) return Nothing<T>();
        try
        {
            return JsonSerializer.Deserialize<T>(await BytesAsync().ConfigureAwait(false), Json.Options)!;
        }
        catch (JsonException)
        {
            throw new NexgileException("What has come is no JSON, so there is no Runtime at this address.");
        }
    }

    /// <summary>The events of an open line, each when all of it is there: a line can break in the middle of one.</summary>
    internal async IAsyncEnumerable<(string? Id, string Name, string Data)> EventsAsync()
    {
        using var reader = new StreamReader(body, Encoding.UTF8, false, 4096, true);
        var (id, name, data) = ((string?)null, "message", new List<string>());
        while (await reader.ReadLineAsync(cut.Token).ConfigureAwait(false) is { } line)
        {
            Alive(cut, time);
            var (field, value) = line.Split(':', 2) is [var before, var after] ? (before, after.StartsWith(' ') ? after[1..] : after) : (line, "");
            if (field == "id") id = value;
            else if (field == "event") name = value;
            else if (field == "data") data.Add(value);
            if (line.Length > 0) continue;
            if (data.Count > 0) yield return (id, name, string.Join('\n', data));
            (name, data) = ("message", []);
        }
    }

    public void Dispose()
    {
        cut.Cancel();
        response.Dispose();
        cut.Dispose();
    }
}

/// <summary>The line to the Runtime: one request, tried again as long as that is right, through a proxy and with certificates of the company.</summary>
[System.Diagnostics.CodeAnalysis.SuppressMessage("Design", "CA1001", Justification = "It lives as long as the program, as HttpClient is meant to.")]
internal sealed partial class Line
{
    private readonly RuntimeOptions _options;
    private readonly HttpClient _http;

    internal string Address { get; }

    internal Line(string address, RuntimeOptions options)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https") || uri.UserInfo != "") throw new ArgumentException("The address of the Runtime begins with https:// and has no name and password in it.");
        (Address, _options) = (address.TrimEnd('/'), options);
        var handler = new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false, ConnectTimeout = TimeSpan.FromSeconds(20), PooledConnectionLifetime = TimeSpan.FromMinutes(5) };
        if (options.Proxy is not null)
        {
            var way = new Uri(options.Proxy.Contains("://", StringComparison.Ordinal) ? options.Proxy : $"http://{options.Proxy}");
            var proof = way.UserInfo.Split(':', 2).Select(Uri.UnescapeDataString).ToArray();
            handler.Proxy = new WebProxy(new Uri(way.GetLeftPart(UriPartial.Authority).Replace($"{way.UserInfo}@", "", StringComparison.Ordinal))) { Credentials = way.UserInfo == "" ? null : new NetworkCredential(proof[0], proof.ElementAtOrDefault(1)) };
        }
        if (options.Certificates is not null)
        {
            var own = new X509Certificate2Collection();
            own.ImportFromPemFile(options.Certificates);
            handler.SslOptions.RemoteCertificateValidationCallback = (_, shown, chain, errors) => errors == SslPolicyErrors.None || (errors == SslPolicyErrors.RemoteCertificateChainErrors && IsFrom(own, shown!, chain!));
        }
        _http = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
    }

    /// <summary>For what the machine does not trust by itself: whether one of these authorities stands behind it.</summary>
    private static bool IsFrom(X509Certificate2Collection own, X509Certificate shown, X509Chain chain)
    {
        using var again = new X509Chain { ChainPolicy = { TrustMode = X509ChainTrustMode.CustomRootTrust, RevocationMode = X509RevocationMode.NoCheck } };
        // that it is one for servers
        again.ChainPolicy.ApplicationPolicy.Add(new Oid("1.3.6.1.5.5.7.3.1"));
        again.ChainPolicy.CustomTrustStore.AddRange(own);
        foreach (var one in chain.ChainElements) again.ChainPolicy.ExtraStore.Add(one.Certificate);
        using var certificate = new X509Certificate2(shown);
        return again.Build(certificate);
    }

    [GeneratedRegex("^[\\x21-\\x7e]+$")] private static partial Regex Key();

    private async Task<Answer> OnceAsync(string method, string path, Func<HttpContent?> body, Dictionary<string, string> headers, Time time)
    {
        // outside of what is tried again: who gives the key can say no
        var key = (await _options.AccessKey(time.Token).ConfigureAwait(false))?.Trim();
        // .NET would put the whole header into its error
        if (key is not null && !Key().IsMatch(key)) throw new ArgumentException("The access key is empty, or holds a sign that no key has.");
        var cut = CancellationTokenSource.CreateLinkedTokenSource(time.Token);
        HttpResponseMessage? response = null;
        try
        {
            Answer.Alive(cut, time);
            using var asked = new HttpRequestMessage(new HttpMethod(method), new Uri(Address + path)) { Content = body() };
            foreach (var (name, value) in headers) asked.Headers.TryAddWithoutValidation(name, value);
            if (key is not null) asked.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            response = await _http.SendAsync(asked, HttpCompletionOption.ResponseHeadersRead, cut.Token).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.ProxyAuthenticationRequired) throw new HttpRequestException(HttpRequestError.ProxyTunnelError, "the proxy has answered 407");
            return new Answer(response, await response.Content.ReadAsStreamAsync(cut.Token).ConfigureAwait(false), cut, time);
        }
        catch
        {
            response?.Dispose();
            cut.Dispose();
            throw;
        }
    }

    /// <summary>What <paramref name="work"/> makes of the answer to a request, when that is a yes. A line that breaks, also in there, is tried again. Whoever wants the answer itself disposes of it.</summary>
    internal async Task<T> OpenAsync<T>(string method, string path, Asked asked, Time time, Func<Answer, Task<T>> work)
    {
        var query = string.Join('&', (asked.Query ?? new Dictionary<string, object?>()).Where(one => one.Value is not null).Select(one => $"{Uri.EscapeDataString(one.Key)}={Uri.EscapeDataString(one.Value is true ? "yes" : Convert.ToString(one.Value, CultureInfo.InvariantCulture)!)}"));
        var bytes = asked.Body as byte[] ?? (asked.Body is null ? null : JsonSerializer.SerializeToUtf8Bytes(asked.Body, Json.Options));
        // on a line that it has kept, .NET sends what has no content a second time by itself, and nobody would hear that there was a first one
        HttpContent? Body() => bytes is null ? (method == "GET" ? null : new ByteArrayContent([])) : new ByteArrayContent(bytes) { Headers = { ContentType = new(asked.Body is byte[] ? "application/octet-stream" : "application/json") } };
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { ["Accept"] = "application/json" };
        foreach (var (name, value) in _options.Headers.Concat(asked.Headers ?? new Dictionary<string, string>())) headers[name] = value;
        // a second one could do something twice: it goes again only when nobody has taken the first
        var isOnce = method == "POST" && !headers.ContainsKey("Idempotency-Key");
        // the Runtime may have done it, and nobody has heard
        var mayBeDone = false;
        var (patience, begun) = (new Time(_options.Patience, default), 0);
        for (var tries = 0; ; tries++)
        {
            var pause = TimeSpan.FromMilliseconds(Math.Min(16_000, 500 << Math.Min(tries, 6)) * (0.75 + Random.Shared.NextDouble() / 2));
            await time.SleepAsync(TimeSpan.Zero).ConfigureAwait(false);
            RefusedException refused;
            try
            {
                var answer = await OnceAsync(method, query == "" ? path : $"{path}?{query}", Body, headers, time).ConfigureAwait(false);
                object? made = null;
                try
                {
                    if (answer.Status < 300) return (T)(made = await work(answer).ConfigureAwait(false))!;
                    refused = await RefusalAsync(answer).ConfigureAwait(false);
                }
                finally
                {
                    if (made != (object)answer) answer.Dispose();
                    // a long answer that breaks may be asked for again, but not for ever
                    if (answer.Status < 300 && ++begun < 8) patience = new Time(_options.Patience, default);
                }
            }
            catch (Exception error) when (error is HttpRequestException or IOException or OperationCanceledException)
            {
                await time.SleepAsync(TimeSpan.Zero).ConfigureAwait(false);
                if (error.InnerException is AuthenticationException) throw new NotReachedException($"The certificate of {Address} is not one that is trusted here: {error.InnerException.Message} Name the authority of your company with Certificates.");
                var what = (error as HttpRequestException)?.HttpRequestError;
                var isTaken = what is not (HttpRequestError.ConnectionError or HttpRequestError.NameResolutionError);
                if ((isOnce && isTaken) || pause >= patience.Left || what == HttpRequestError.ProxyTunnelError) throw new NotReachedException($"{Address} did not answer: {error.Message}");
                mayBeDone |= isTaken;
                await time.SleepAsync(pause).ConfigureAwait(false);
                continue;
            }
            // what is not there any more after such a try is what this one wanted
            if (method == "DELETE" && mayBeDone && refused.Status == 404) return Answer.Nothing<T>();
            mayBeDone |= refused.Status is 502 or 504;
            // a budget that is used up says when it is there again, and that can be next month
            var wait = refused.RetryAfter is { } after ? (after > TimeSpan.Zero ? after : TimeSpan.Zero) + TimeSpan.FromMilliseconds(50) : pause;
            // nobody has done anything with a request that was answered with one of these, or it can be sent again
            if (refused.Status is not (429 or 502 or 503 or 504) || (isOnce && refused.Status != 429) || wait >= patience.Left || wait >= time.Left) throw refused;
            await time.SleepAsync(wait).ConfigureAwait(false);
        }
    }

    private static async Task<RefusedException> RefusalAsync(Answer answer)
    {
        if (answer.Status < 400) return new(answer.Status, Json.Of(new { code = "moved", message = $"This is not the address of the Runtime: it leads on to {answer.LeadsTo}. Nobody follows that with a key." }));
        try
        {
            return new(answer.Status, (await answer.JsonAsync<JsonElement>().ConfigureAwait(false)).Get("error") ?? default, answer.RetryAfter);
        }
        catch (NexgileException)
        {
            // a proxy or a load balancer has answered
            return new(answer.Status, default, answer.RetryAfter);
        }
    }
}
