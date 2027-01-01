using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Nexgile.Runtime.Shapes;

namespace Nexgile.Runtime;

/// <summary>For everything that is not usual.</summary>
public sealed class RuntimeOptions
{
    /// <summary>What gives the access key for each request, such as a token of the sign-in service.</summary>
    public Func<CancellationToken, ValueTask<string?>> AccessKey { get; set; } = _ => new(Environment.GetEnvironmentVariable("NEXGILE_ACCESS_KEY"));

    /// <summary><c>http://name:password@proxy.acme.example:3128</c>. Without it, the settings of the machine hold.</summary>
    public string? Proxy { get; set; }

    /// <summary>A file with certificates (PEM) that are trusted besides those of the machine.</summary>
    public string? Certificates { get; set; }

    /// <summary>So long a request is tried again when nobody answers, or the answer is "later".</summary>
    public TimeSpan Patience { get; set; } = TimeSpan.FromMinutes(2);

    /// <summary>Headers of each request.</summary>
    public IDictionary<string, string> Headers { get; } = new Dictionary<string, string>();
}

/// <summary>The Agent Runtime of a company. Make one, and use it from everywhere.</summary>
/// <example><code>
/// var finance = new NexgileRuntime().Area("finance");
/// var run = await finance.StartAsync("refund", new { letterId = "letter-104" }, key: "letter-104");
/// Console.WriteLine((await run.ResultAsync()).Output);
/// </code></example>
public sealed class NexgileRuntime
{
    private readonly Line _line;

    /// <summary>Without <paramref name="address"/> and <paramref name="accessKey"/> it takes the variables NEXGILE_RUNTIME and NEXGILE_ACCESS_KEY.</summary>
    public NexgileRuntime(string? address = null, string? accessKey = null, RuntimeOptions? options = null)
    {
        options ??= new RuntimeOptions();
        if (accessKey is not null) options.AccessKey = _ => new(accessKey);
        if (string.IsNullOrEmpty(address)) address = Environment.GetEnvironmentVariable("NEXGILE_RUNTIME");
        if (string.IsNullOrEmpty(address)) throw new ArgumentException("Where is the Runtime? Give its address, or put it into the variable NEXGILE_RUNTIME.", nameof(address));
        _line = new Line(address, options);
    }

    /// <summary>What stands under this name in the settings, such as <c>finance</c>. An access key belongs to one area.</summary>
    public Area Area(string name) => new(_line, name);

    public override string ToString() => $"NexgileRuntime({_line.Address})";
}

/// <summary>A file that was handed in. It stands in the input of a start as it is.</summary>
public sealed record SentFile(string Id, Shapes.FileInfo Info);

/// <summary>How far a file is that is being handed in: so many bytes the Runtime has, of <paramref name="Size"/>. With the number <paramref name="File"/> a program goes on that has ended meanwhile.</summary>
public sealed record FileOnItsWay(string File, long Sent, long Size);

/// <summary>How a file is handed in, when its bytes and its name do not say it all.</summary>
public sealed class SendingFile
{
    /// <summary>Ten minutes when nothing is said.</summary>
    public TimeSpan? Limit { get; init; }

    /// <summary>Told as soon as the Runtime knows the file, and after each piece: for a bar that shows how far it is.</summary>
    public IProgress<FileOnItsWay>? Progress { get; init; }

    /// <summary>The number of a file that an earlier program has begun to hand in: it goes on behind what is there. After a day the Runtime has deleted it.</summary>
    public string? GoesOnWith { get; init; }
}

/// <summary>One area of a Runtime, for whoever holds a key of it.</summary>
public sealed partial class Area
{
    /// <summary>So many bytes of a file go in one request.</summary>
    private const int Piece = 1024 * 1024;
    private static readonly Dictionary<string, string[]> Routes = Api.Routes.Split('\n').Select(line => line.Trim().Split(' ')).ToDictionary(one => one[0]);

    internal Area(Line line, string name) => (Line, Name) = (line, name);

    internal Line Line { get; }

    public string Name { get; }

    public override string ToString() => $"Area({Name} of {Line.Address})";

    [GeneratedRegex("\\{(\\w+)\\}")] private static partial Regex Names();

    /// <summary>The method and the address of a route, and what of the values stands in its query.</summary>
    internal (string Method, string Path, Dictionary<string, object?> Query) Way(string operation, Dictionary<string, object?>? values)
    {
        if (!Routes.TryGetValue(operation, out var route)) throw new ArgumentException($"There is no route {operation} that a program may call.");
        var query = new Dictionary<string, object?>(values ?? []);
        var path = Names().Replace(route[2], one =>
        {
            var name = one.Groups[1].Value;
            query.Remove(name, out var value);
            return Uri.EscapeDataString((name == "area" ? Name : value?.ToString()) is { Length: > 0 } given ? given : throw new ArgumentException($"{operation} needs {name}."));
        });
        return (route[1], path, query);
    }

    /// <summary>
    /// Any route that a program may call (docs/agents/runtime-openapi.json): <c>CallAsync("schedules.list", new() { ["search"] = "month" })</c>. A POST is sent
    /// again after a line that broke only when it has the header <c>Idempotency-Key</c>.
    /// </summary>
    public Task<JsonElement> CallAsync(string operation, Dictionary<string, object?>? values = null, object? body = null, IReadOnlyDictionary<string, string>? headers = null, CancellationToken cancellationToken = default) =>
        AskAsync<JsonElement>(operation, values, new Time(null, cancellationToken), body, headers);

    internal Task<T> AskAsync<T>(string operation, Dictionary<string, object?>? values, Time time, object? body = null, IReadOnlyDictionary<string, string>? headers = null)
    {
        var (method, path, query) = Way(operation, values);
        return Line.OpenAsync(method, path, new Asked(query, body, headers), time, answer => answer.JsonAsync<T>());
    }

    // ── runs ──

    /// <summary>
    /// Starts a run. The same <paramref name="key"/> is the same start for 30 days, such as the number of the letter. Without one the library makes one, so
    /// that a line that breaks makes no second run. <paramref name="headers"/> go on to the systems (docs/agents/starts.md).
    /// <paramref name="connections"/> says which one to work with, where an administrator has set up several under one name: <c>new() { ["supplier"] = "south" }</c>.
    /// </summary>
    public async Task<Run> StartAsync(string workflow, object? input = null, string? key = null, string? package = null, string? trigger = null, StartRequestWebhook? webhook = null, IReadOnlyDictionary<string, string>? headers = null, Dictionary<string, string>? connections = null, CancellationToken cancellationToken = default)
    {
        var body = new Dictionary<string, object?> { ["input"] = input ?? new { }, ["package"] = package, ["trigger"] = trigger, ["connections"] = connections, ["webhook"] = webhook is null ? null : new { address = webhook.Address, events = webhook.Events } };
        var all = new Dictionary<string, string>(headers ?? new Dictionary<string, string>(), StringComparer.OrdinalIgnoreCase) { ["Idempotency-Key"] = key ?? Guid.NewGuid().ToString() };
        var started = await AskAsync<Started>("runs.start", new() { ["workflow"] = workflow }, new Time(null, cancellationToken), body.Where(one => one.Value is not null).ToDictionary(), all).ConfigureAwait(false);
        return new Run(this, started.RunId, started);
    }

    /// <summary>A run that was started before.</summary>
    public Run Run(string id) => new(this, id, null);

    /// <summary>The runs of the area, the newest first: <c>RunsAsync(new() { ["state"] = "failed" })</c>.</summary>
    public async IAsyncEnumerable<RunRow> RunsAsync(Dictionary<string, object?>? filters = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        for (string? before = null; ;)
        {
            var page = await AskAsync<RunPage>("runs.list", new(filters ?? []) { ["before"] = before }, new Time(null, cancellationToken)).ConfigureAwait(false);
            foreach (var one in page.Runs) yield return one;
            if ((before = page.Next) is null) yield break;
        }
    }

    /// <summary>What can be started in the area.</summary>
    public Task<Starts> StartsAsync(CancellationToken cancellationToken = default) => AskAsync<Starts>("starts.list", null, new Time(null, cancellationToken));

    /// <summary>
    /// What happens in all runs that this key has started, or <paramref name="everybody"/>: <c>run.done</c> and <c>run.failed</c>, or other <paramref name="events"/>. It
    /// does not end by itself. Keep the <c>Id</c> of the last event, and give it as <paramref name="after"/>.
    /// </summary>
    public IAsyncEnumerable<RunEvent> FollowAsync(IEnumerable<string>? events = null, string? after = null, string? workflow = null, string? package = null, bool everybody = false, TimeSpan? limit = null, CancellationToken cancellationToken = default) =>
        EventsAsync(Way("events.follow", new() { ["events"] = string.Join(',', events ?? ["run.done", "run.failed"]), ["workflow"] = workflow, ["package"] = package, ["of"] = everybody ? "all" : null }), null, after, new Time(limit, cancellationToken));

    /// <summary>The events of an open line, or of pages where the Runtime opens none. After a break it goes on behind the last one.</summary>
    internal async IAsyncEnumerable<RunEvent> EventsAsync((string Method, string Path, Dictionary<string, object?> Query) way, string? run, string? after, Time time)
    {
        RunEvent Made(string name, JsonElement data) => new(name, run ?? data.Text("run")!, data.GetProperty("number").GetInt64(), data.GetProperty("at").GetDateTimeOffset(), data, after!);
        for (var broken = 0; ;)
        {
            var headers = new Dictionary<string, string> { ["Accept"] = "text/event-stream" };
            if (after is not null) headers["Last-Event-ID"] = after;
            var pause = TimeSpan.FromSeconds(1);
            using (var answer = await Line.OpenAsync(way.Method, way.Path, new Asked(new Dictionary<string, object?>(way.Query) { ["after"] = after }, null, headers), time, Task.FromResult).ConfigureAwait(false))
            {
                if (answer.Status == 204) yield break;
                var lines = (answer.IsStream ? answer.EventsAsync() : PageAsync(answer)).GetAsyncEnumerator(time.Token);
                await using var _ = lines.ConfigureAwait(false);
                while (true)
                {
                    try
                    {
                        if (!await lines.MoveNextAsync().ConfigureAwait(false)) break;
                    }
                    catch (Exception error) when (error is HttpRequestException or IOException or OperationCanceledException)
                    {
                        if (++broken > 20) throw new NotReachedException($"The line to {Line.Address} breaks again and again.");
                        break;
                    }
                    var (id, name, data) = lines.Current;
                    (broken, after) = (0, id ?? after);
                    if (name == "") yield break;
                    if (name != "alive") yield return Made(name, Json.Read(data));
                }
            }
            await time.SleepAsync(pause).ConfigureAwait(false);
        }
    }

    /// <summary>What has happened until now, where the Runtime opens no line. One without a name is the end.</summary>
    private static async IAsyncEnumerable<(string? Id, string Name, string Data)> PageAsync(Answer answer)
    {
        var page = await answer.JsonAsync<JsonElement>().ConfigureAwait(false);
        foreach (var one in page.Items("events"))
        {
            // those of an area have their names already, and those of a run are as the record has them
            var (name, data) = one.Text("type") is { } known ? (known, one) : RunEvent.Named(one);
            yield return (one.Text("id") ?? one.Text("number"), name, data.GetRawText());
        }
        if (page.Text("last") is { } last) yield return (last, "alive", "");
        if (page.Text("state") is "done" or "failed" or "canceled" or "overdue" && page.Text("more") != "True") yield return (null, "", "");
    }

    /// <summary>Brings an event to the runs that wait for it, and says how many did. 0: nobody keeps it, so bring it again later.</summary>
    public async Task<long> TellAsync(string @event, string key, object? value = null, string? idempotencyKey = null, CancellationToken cancellationToken = default) =>
        (long)(await AskAsync<Told>("events.tell", null, new Time(null, cancellationToken), new { @event, key, value = value ?? new { } }, new Dictionary<string, string> { ["Idempotency-Key"] = idempotencyKey ?? Guid.NewGuid().ToString() }).ConfigureAwait(false)).Heard;

    // ── files ──

    public Task<SentFile> SendFileAsync(string path, CancellationToken cancellationToken = default) => SendFileAsync(path, new SendingFile(), cancellationToken);

    /// <summary>As <see cref="SendFileAsync(string, CancellationToken)"/>, with a bar, or from where an earlier program has stopped.</summary>
    public async Task<SentFile> SendFileAsync(string path, SendingFile how, CancellationToken cancellationToken = default)
    {
        var file = File.OpenRead(path);
        await using var _ = file.ConfigureAwait(false);
        return await SendFileAsync(file, Path.GetFileName(path), how, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Hands in a file in pieces, goes on after a break, and waits until somebody has looked into it, ten minutes at most. <see cref="FileRefusedException"/> when nobody gets it.</summary>
    public Task<SentFile> SendFileAsync(Stream source, string name, TimeSpan? limit = null, CancellationToken cancellationToken = default) => SendFileAsync(source, name, new SendingFile { Limit = limit }, cancellationToken);

    /// <summary>As <see cref="SendFileAsync(Stream, string, TimeSpan?, CancellationToken)"/>, with a bar, or from where an earlier program has stopped.</summary>
    public async Task<SentFile> SendFileAsync(Stream source, string name, SendingFile how, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(source);
        ArgumentNullException.ThrowIfNull(how);
        var time = new Time(how.Limit ?? TimeSpan.FromMinutes(10), cancellationToken);
        var (begins, size) = (source.Position, source.Length - source.Position);
        Shapes.FileInfo info;
        if (how.GoesOnWith is null)
        {
            var digest = Hex(await SHA256.HashDataAsync(source, cancellationToken).ConfigureAwait(false));
            info = await AskAsync<Shapes.FileInfo>("files.begin", new() { ["name"] = name, ["size"] = size, ["digest"] = digest }, time, Array.Empty<byte>(), new Dictionary<string, string> { ["Idempotency-Key"] = Guid.NewGuid().ToString() }).ConfigureAwait(false);
        }
        else
        {
            info = await AskAsync<Shapes.FileInfo>("files.get", new() { ["file"] = how.GoesOnWith }, time).ConfigureAwait(false);
            if (info.Size != size) throw new ArgumentException($"The file {how.GoesOnWith} has {info.Size} bytes, and this one {size}: it is another one.", nameof(source));
        }
        var file = info.Id;
        how.Progress?.Report(new FileOnItsWay(file, info.Received, size));
        while (info.State == "coming" && info.Received < size)
        {
            source.Position = begins + info.Received;
            var piece = new byte[Math.Min(Piece, size - info.Received)];
            await source.ReadExactlyAsync(piece, cancellationToken).ConfigureAwait(false);
            try
            {
                info = await AskAsync<Shapes.FileInfo>("files.go_on", new() { ["file"] = file, ["from"] = info.Received }, time, piece).ConfigureAwait(false);
            }
            catch (RefusedException error) when (error.Reason == "other_place")
            {
                // more of it is there than we have heard
                info = await AskAsync<Shapes.FileInfo>("files.get", new() { ["file"] = file }, time).ConfigureAwait(false);
            }
            how.Progress?.Report(new FileOnItsWay(file, info.Received, size));
        }
        return await LookedAtAsync(name, info, time).ConfigureAwait(false);
    }

    /// <summary>Hands in a file by the way to it in a system that the area knows. <paramref name="place"/> is the name that the area has for the system, and <paramref name="path"/> is the way to the file below that place, or its whole address. One that is larger than the area takes stays there, and a run reads only the parts that it needs. While the system is away, it is asked again, ten minutes at most.</summary>
    public async Task<SentFile> LinkFileAsync(string place, string path, TimeSpan? limit = null, CancellationToken cancellationToken = default)
    {
        var time = new Time(limit ?? TimeSpan.FromMinutes(10), cancellationToken);
        // asked twice, there is one link more, and no run begins with it
        var once = new Dictionary<string, string> { ["Idempotency-Key"] = Guid.NewGuid().ToString() };
        var info = await AskAsync<Shapes.FileInfo>("files.link", new(), time, new { place, path }, once).ConfigureAwait(false);
        return await LookedAtAsync(info.Name, info, time).ConfigureAwait(false);
    }

    private async Task<SentFile> LookedAtAsync(string name, Shapes.FileInfo info, Time time)
    {
        while (info.State is "coming" or "waiting")
        {
            await time.SleepAsync(TimeSpan.FromSeconds(1)).ConfigureAwait(false);
            info = await AskAsync<Shapes.FileInfo>("files.get", new() { ["file"] = info.Id }, time).ConfigureAwait(false);
        }
        return info.State == "refused" ? throw new FileRefusedException(name, info.Problem) : new SentFile(info.Id, info);
    }

    /// <summary>The bytes of a file.</summary>
    public async Task<byte[]> FetchFileAsync(string id, CancellationToken cancellationToken = default)
    {
        var info = await AskAsync<Shapes.FileInfo>("files.get", new() { ["file"] = id }, new Time(null, cancellationToken)).ConfigureAwait(false);
        return await BytesAsync(Way("files.content", new() { ["file"] = id }).Path, info.Digest, cancellationToken).ConfigureAwait(false);
    }

    private static string Hex(byte[] digest) => Convert.ToHexString(digest).ToLowerInvariant();

    internal Task<byte[]> BytesAsync(string path, string? digest, CancellationToken cancellationToken) =>
        Line.OpenAsync("GET", path, new Asked(Headers: new Dictionary<string, string> { ["Accept"] = "*/*" }), new Time(null, cancellationToken), async answer =>
        {
            var bytes = await answer.BytesAsync().ConfigureAwait(false);
            // as when the line had broken: it is fetched once more
            return digest is null || digest == Hex(SHA256.HashData(bytes)) ? bytes : throw new IOException("the file did not come whole");
        });

    /// <summary>A workflow or an agent that an administrator has opened for other platforms (docs/agents/asked-by-others.md): for questions, approvals and conversations.</summary>
    /// <remarks><paramref name="connections"/> holds for everything that is begun with it, as with <see cref="StartAsync"/>.</remarks>
    public Agent Agent(string name, Dictionary<string, string>? connections = null) => new(this, name, connections);

    /// <summary>What agents remember about a customer, a person, a case or the area.</summary>
    public Memory Memory => new(this);

    /// <summary>
    /// Checks for a program with a model of its own (docs/agents/checks-for-programs.md), by one or several policies of the area:
    /// <c>finance.Guard(["shop"]).PromptAsync(text)</c>. An answer is waited for ten seconds, or for <paramref name="limit"/>. When the Runtime does not answer in
    /// time, or with a 500, the call throws, and nothing goes on unchecked. With <paramref name="whenAway"/> what was given goes on as it is, with
    /// <c>not_checked</c> among its <c>Gaps</c>, and this hears why, so that somebody can note it. A no of the Runtime always throws.
    /// </summary>
    public Guard Guard(IReadOnlyList<string> policies, Action<NexgileException>? whenAway = null, TimeSpan? limit = null) => new(this, policies, whenAway, limit);
}
