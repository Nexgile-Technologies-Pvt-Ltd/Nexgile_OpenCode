using System.Runtime.CompilerServices;
using System.Text.Json;

namespace Nexgile.Runtime;

/// <summary>A file that a task has brought out: <c>agent.FetchFileAsync(file)</c>.</summary>
public sealed record TaskFile(string Name, string? Type, Uri Url);

/// <summary>A file for a field of the input.</summary>
public sealed record InputFile(string Name, byte[] Bytes);

/// <summary>Something that an agent was asked, as it was when it was read last. Answer, approve, refuse and wait give it as it is then.</summary>
public sealed class AgentTask
{
    private static readonly string[] Settled = ["input-required", "completed", "failed", "canceled", "rejected"];
    private readonly Agent _agent;

    internal AgentTask(Agent agent, JsonElement raw)
    {
        var status = raw.GetProperty("status");
        (_agent, Id, ContextId, State) = (agent, raw.Text("id")!, raw.Text("contextId")!, StateIn(status));
        var made = raw.Items("artifacts").SelectMany(one => one.Items("parts")).ToList();
        var said = made.Count > 0 ? made : (status.Get("message")?.Items("parts") ?? []).ToList();
        Text = string.Join("\n\n", said.Select(part => part.Text("text")).OfType<string>());
        Data = Json.Of(said.Select(part => part.Get("data")).OfType<JsonElement>().Where(one => one.ValueKind == JsonValueKind.Object).SelectMany(one => one.EnumerateObject()).GroupBy(one => one.Name).ToDictionary(one => one.Key, one => one.Last().Value));
        Files = said.Where(part => part.Get("url") is not null).Select(part => new TaskFile(part.Text("filename") ?? "file", part.Text("mediaType"), new Uri(part.Text("url")!))).ToList();
    }

    public string Id { get; }
    public string ContextId { get; }

    /// <summary><c>submitted</c>, <c>working</c>, <c>input-required</c>, <c>completed</c>, <c>failed</c> or <c>canceled</c>.</summary>
    public string State { get; }

    /// <summary>What it answers, asks, or says about its end.</summary>
    public string Text { get; }
    public JsonElement Data { get; }
    public IReadOnlyList<TaskFile> Files { get; }

    /// <summary>What the person is asked: <c>title</c>, and the fields as <c>form</c>.</summary>
    public JsonElement? Question => State == "input-required" && Data.Get("question") is not null ? Data : null;

    /// <summary>What waits for a yes: <c>title</c>, <c>action</c>, <c>amount</c>, <c>input</c>.</summary>
    public JsonElement? Approval => State == "input-required" && Data.Get("approval") is not null ? Data : null;

    internal bool IsSettled => IsSettledIn(State);
    internal static bool IsSettledIn(string state) => Settled.Contains(state);

    public override string ToString() => $"AgentTask({Id}, {State})";

    internal static string StateIn(JsonElement status) => (status.Text("state") ?? "").Replace("TASK_STATE_", "", StringComparison.Ordinal).ToLowerInvariant().Replace('_', '-');

    /// <summary>Answers the question with its fields.</summary>
    public Task<AgentTask> AnswerAsync(object data, CancellationToken cancellationToken = default) => _agent.SendAsync(new { data }, null, null, ContextId, this, new Time(null, cancellationToken));

    public Task<AgentTask> ApproveAsync(CancellationToken cancellationToken = default) => DecideAsync("yes", null, cancellationToken);

    public Task<AgentTask> RefuseAsync(string reason, CancellationToken cancellationToken = default) => DecideAsync("no", reason, cancellationToken);

    private Task<AgentTask> DecideAsync(string answer, string? reason, CancellationToken cancellationToken)
    {
        if (Approval?.Get("approval") is not { } approval) throw new InvalidOperationException("Nothing waits for a yes here.");
        return AnswerAsync(reason is null ? new { approval, answer } : new { approval, answer, reason }, cancellationToken);
    }

    public async Task<AgentTask> CancelAsync(CancellationToken cancellationToken = default) => new(_agent, await _agent.AskAsync("POST", $"/tasks/{Uri.EscapeDataString(Id)}:cancel", new { }, new Time(null, cancellationToken)).ConfigureAwait(false));

    /// <summary>The task when it is over, or asks the person something.</summary>
    public Task<AgentTask> WaitAsync(TimeSpan? limit = null, CancellationToken cancellationToken = default) => WaitAsync(new Time(limit, cancellationToken));

    internal async Task<AgentTask> WaitAsync(Time time)
    {
        var path = $"/tasks/{Uri.EscapeDataString(Id)}";
        while (true)
        {
            var now = new AgentTask(_agent, await _agent.AskAsync("GET", path, null, time).ConfigureAwait(false));
            if (now.IsSettled) return now;
            try
            {
                using var answer = await _agent.OpenAsync("POST", $"{path}:subscribe", new { }, "text/event-stream", time, Task.FromResult).ConfigureAwait(false);
                await foreach (var (_, _, data) in answer.EventsAsync().ConfigureAwait(false))
                {
                    // it begins with the task as it is now, and that can be another one than what we know
                    if (StateIn(Json.Read(data).Get("task")?.Get("status") ?? default) != now.State) break;
                }
            }
            catch (Exception error) when (error is HttpRequestException or IOException or OperationCanceledException || error is RefusedException { Status: 400 or 409 })
            {
                // the line broke, or it was over before the line was there: it is looked at again
            }
            await time.SleepAsync(TimeSpan.FromMilliseconds(200)).ConfigureAwait(false);
        }
    }
}

/// <summary>
/// What stands under "They ask ours" in the Console, over the open protocol A2A: for questions, approvals and conversations. It wants the key of a platform
/// that asks our agents, or a token of the sign-in service. In the name of a person, the access key is their token.
/// </summary>
public sealed class Agent
{
    private readonly Area _area;

    private readonly string? _chosen;

    internal Agent(Area area, string name, Dictionary<string, string>? connections)
    {
        (_area, Name) = (area, name);
        if (connections is { Count: > 0 }) _chosen = string.Join(", ", connections.Select(one => $"{one.Key}={one.Value}"));
    }

    public string Name { get; }

    public override string ToString() => $"Agent({Name})";

    /// <summary>Hands words to the agent, and waits until it is done or asks something. The same <paramref name="messageId"/> is the same request.</summary>
    public Task<AgentTask> SendAsync(string text, string? messageId = null, string? contextId = null, TimeSpan? limit = null, CancellationToken cancellationToken = default) =>
        SendAsync(new { text }, null, messageId, contextId, null, new Time(limit, cancellationToken));

    /// <summary>The same with the fields of the input, and with files for those that take one, by their names.</summary>
    public Task<AgentTask> SendAsync(object data, IReadOnlyDictionary<string, InputFile>? files = null, string? messageId = null, string? contextId = null, TimeSpan? limit = null, CancellationToken cancellationToken = default) =>
        SendAsync(new { data }, files, messageId, contextId, null, new Time(limit, cancellationToken));

    /// <summary>The same without waiting: the task as it is at once. At each change the Runtime calls the address <paramref name="webhook"/>, which begins with https and lies at a host that an administrator has allowed. <c>Webhook.Check</c> knows such a call.</summary>
    public Task<AgentTask> BeginAsync(string text, Uri? webhook = null, string? messageId = null, string? contextId = null, TimeSpan? limit = null, CancellationToken cancellationToken = default) =>
        HandInAsync(new { text }, null, messageId, contextId, null, webhook, new Time(limit, cancellationToken));

    /// <summary>The same with the fields of the input, and with files for those that take one, by their names.</summary>
    public Task<AgentTask> BeginAsync(object data, Uri? webhook = null, IReadOnlyDictionary<string, InputFile>? files = null, string? messageId = null, string? contextId = null, TimeSpan? limit = null, CancellationToken cancellationToken = default) =>
        HandInAsync(new { data }, files, messageId, contextId, null, webhook, new Time(limit, cancellationToken));

    internal async Task<AgentTask> SendAsync(object said, IReadOnlyDictionary<string, InputFile>? files, string? messageId, string? contextId, AgentTask? task, Time time)
    {
        var now = await HandInAsync(said, files, messageId, contextId, task, null, time).ConfigureAwait(false);
        return now.IsSettled ? now : await now.WaitAsync(time).ConfigureAwait(false);
    }

    internal async Task<AgentTask> HandInAsync(object said, IReadOnlyDictionary<string, InputFile>? files, string? messageId, string? contextId, AgentTask? task, Uri? webhook, Time time)
    {
        var parts = (files ?? new Dictionary<string, InputFile>()).Select(one => (object)new { raw = Convert.ToBase64String(one.Value.Bytes), filename = one.Value.Name, metadata = new { field = one.Key } }).Prepend(said);
        var message = new Dictionary<string, object?> { ["messageId"] = messageId ?? Guid.NewGuid().ToString(), ["role"] = "ROLE_USER", ["parts"] = parts };
        if (task is not null) message["taskId"] = task.Id;
        else if (contextId is not null) message["contextId"] = contextId;
        var configuration = new Dictionary<string, object> { ["returnImmediately"] = true };
        if (webhook is not null) configuration["taskPushNotificationConfig"] = new { url = webhook.OriginalString };
        var sent = await AskAsync("POST", "/message:send", new { message, configuration }, time).ConfigureAwait(false);
        return new AgentTask(this, sent.GetProperty("task"));
    }

    /// <summary>A task that was begun before.</summary>
    public async Task<AgentTask> TaskAsync(string id, CancellationToken cancellationToken = default) => new(this, await AskAsync("GET", $"/tasks/{Uri.EscapeDataString(id)}", null, new Time(null, cancellationToken)).ConfigureAwait(false));

    /// <summary>A conversation. The agent knows what was said in it.</summary>
    public Talk Talk(string? contextId = null) => new(this, contextId);

    /// <summary>The bytes of one of the files of a task.</summary>
    public Task<byte[]> FetchFileAsync(TaskFile file, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(file);
        var below = file.Url.PathAndQuery.IndexOf($"/a2a/{Uri.EscapeDataString(_area.Name)}/", StringComparison.Ordinal);
        if (below < 0 || file.Url.Host != new Uri(_area.Line.Address).Host) throw new ArgumentException("This file does not lie at the Runtime that is asked here, so nobody shows it the key.");
        return _area.BytesAsync(file.Url.PathAndQuery[below..], null, cancellationToken);
    }

    internal Task<JsonElement> AskAsync(string method, string below, object? body, Time time) => OpenAsync(method, below, body, "application/json", time, answer => answer.JsonAsync<JsonElement>());

    internal Task<T> OpenAsync<T>(string method, string below, object? body, string wanted, Time time, Func<Answer, Task<T>> work)
    {
        var headers = new Dictionary<string, string> { ["A2A-Version"] = "1.0", ["Accept"] = wanted, ["Idempotency-Key"] = Guid.NewGuid().ToString() };
        if (_chosen is not null) headers["Nexgile-Connections"] = _chosen;
        return _area.Line.OpenAsync(method, $"/a2a/{Uri.EscapeDataString(_area.Name)}/{Uri.EscapeDataString(Name)}{below}", new Asked(null, body, headers), time, work);
    }
}

/// <summary>A conversation with an agent, in the name of a person.</summary>
public sealed class Talk
{
    private readonly Agent _agent;

    internal Talk(Agent agent, string? contextId) => (_agent, ContextId) = (agent, contextId);

    /// <summary>The number of the conversation, with which it can go on later.</summary>
    public string? ContextId { get; private set; }

    /// <summary>What the agent answers: <c>(await talk.SayAsync("Where is my parcel?")).Text</c>.</summary>
    public async Task<AgentTask> SayAsync(string text, TimeSpan? limit = null, CancellationToken cancellationToken = default)
    {
        var answered = await _agent.SendAsync(text, null, ContextId, limit, cancellationToken).ConfigureAwait(false);
        ContextId = answered.ContextId;
        return answered;
    }
    /// <summary>
    /// The answer while the agent writes it: <c>await foreach (var piece in talk.StreamAsync("Where is my parcel?")) Console.Write(piece);</c> It is sent
    /// when the first piece is asked for.
    /// </summary>
    public Pieces StreamAsync(string text, IReadOnlyDictionary<string, InputFile>? files = null, string? messageId = null, TimeSpan? limit = null) => new(this, text, files, messageId ?? Guid.NewGuid().ToString(), limit);

    internal Agent Agent => _agent;

    internal async Task<AgentTask> BegunAsync(string text, IReadOnlyDictionary<string, InputFile>? files, string messageId, Time time)
    {
        var now = await _agent.HandInAsync(new { text }, files, messageId, ContextId, null, null, time).ConfigureAwait(false);
        ContextId = now.ContextId;
        return now;
    }
}

/// <summary>An answer in pieces of text. After the last one, <see cref="Task"/> has it as it counts, and says whether the agent asks for something.</summary>
public sealed class Pieces : IAsyncEnumerable<string>
{
    private readonly Talk _talk;
    private readonly string _sent;
    private readonly string _messageId;
    private readonly IReadOnlyDictionary<string, InputFile>? _files;
    private readonly TimeSpan? _limit;

    internal Pieces(Talk talk, string sent, IReadOnlyDictionary<string, InputFile>? files, string messageId, TimeSpan? limit) => (_talk, _sent, _files, _messageId, _limit) = (talk, sent, files, messageId, limit);

    /// <summary>All of it that is there so far.</summary>
    public string Text { get; private set; } = "";

    /// <summary>Null until the last piece was read.</summary>
    public AgentTask? Task { get; private set; }

    public async IAsyncEnumerator<string> GetAsyncEnumerator(CancellationToken cancellationToken = default)
    {
        var (agent, time) = (_talk.Agent, new Time(_limit, cancellationToken));
        var now = await _talk.BegunAsync(_sent, _files, _messageId, time).ConfigureAwait(false);
        var path = $"/tasks/{Uri.EscapeDataString(now.Id)}";
        Text = "";
        while (!now.IsSettled)
        {
            await foreach (var piece in LineAsync(agent, path, time, cancellationToken).ConfigureAwait(false)) yield return piece;
            now = new AgentTask(agent, await agent.AskAsync("GET", path, null, time).ConfigureAwait(false));
            if (!now.IsSettled) await time.SleepAsync(TimeSpan.FromMilliseconds(200)).ConfigureAwait(false);
        }
        Task = now;
        // what came between the last piece and the end, or all of it when it was written faster than anybody could listen
        if (now.State == "completed" && now.Text.StartsWith(Text, StringComparison.Ordinal) && Next(now.Text, false) is { } rest) yield return rest;
    }

    /// <summary>The pieces of one open line, until it ends or breaks.</summary>
    private async IAsyncEnumerable<string> LineAsync(Agent agent, string path, Time time, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        Answer answer;
        try
        {
            answer = await agent.OpenAsync("POST", $"{path}:subscribe", new { }, "text/event-stream", time, System.Threading.Tasks.Task.FromResult).ConfigureAwait(false);
        }
        catch (RefusedException error) when (error.Status is 400 or 409)
        {
            // it was over before the line was there
            yield break;
        }
        using (answer)
        {
            var events = answer.EventsAsync().GetAsyncEnumerator(cancellationToken);
            await using (events.ConfigureAwait(false))
            {
                while (true)
                {
                    try
                    {
                        if (!await events.MoveNextAsync().ConfigureAwait(false)) yield break;
                    }
                    catch (Exception error) when (error is HttpRequestException or IOException || (error is OperationCanceledException && !cancellationToken.IsCancellationRequested))
                    {
                        // the line broke: it is looked at again
                        yield break;
                    }
                    var said = Json.Read(events.Current.Data);
                    var made = said.Get("artifactUpdate");
                    if (made?.Get("artifact") is { } artifact && artifact.Text("artifactId") == "answer" && made?.Get("lastChunk")?.ValueKind != JsonValueKind.True)
                    {
                        var piece = string.Concat(artifact.Items("parts").Select(part => part.Text("text")));
                        if (Next(piece, made?.Get("append")?.ValueKind == JsonValueKind.True) is { } more) yield return more;
                    }
                    if ((said.Get("statusUpdate") ?? said.Get("task"))?.Get("status") is { } status && AgentTask.IsSettledIn(AgentTask.StateIn(status))) yield break;
                }
            }
        }
    }

    /// <summary>What is new in it. A line that opens anew begins with all of it, and what an agent has written anew stands on a new line.</summary>
    private string? Next(string piece, bool goesOn)
    {
        var before = Text;
        Text = goesOn ? before + piece : piece;
        var more = Text.StartsWith(before, StringComparison.Ordinal) ? Text[before.Length..] : $"\n{Text}";
        return more.Length == 0 ? null : more;
    }
}
