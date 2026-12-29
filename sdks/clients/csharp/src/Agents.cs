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

    internal bool IsSettled => Settled.Contains(State);

    public override string ToString() => $"AgentTask({Id}, {State})";

    private static string StateIn(JsonElement status) => (status.Text("state") ?? "").Replace("TASK_STATE_", "", StringComparison.Ordinal).ToLowerInvariant().Replace('_', '-');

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

    internal Agent(Area area, string name) => (_area, Name) = (area, name);

    public string Name { get; }

    public override string ToString() => $"Agent({Name})";

    /// <summary>Hands words to the agent, and waits until it is done or asks something. The same <paramref name="messageId"/> is the same request.</summary>
    public Task<AgentTask> SendAsync(string text, string? messageId = null, string? contextId = null, TimeSpan? limit = null, CancellationToken cancellationToken = default) =>
        SendAsync(new { text }, null, messageId, contextId, null, new Time(limit, cancellationToken));

    /// <summary>The same with the fields of the input, and with files for those that take one, by their names.</summary>
    public Task<AgentTask> SendAsync(object data, IReadOnlyDictionary<string, InputFile>? files = null, string? messageId = null, string? contextId = null, TimeSpan? limit = null, CancellationToken cancellationToken = default) =>
        SendAsync(new { data }, files, messageId, contextId, null, new Time(limit, cancellationToken));

    internal async Task<AgentTask> SendAsync(object said, IReadOnlyDictionary<string, InputFile>? files, string? messageId, string? contextId, AgentTask? task, Time time)
    {
        var parts = (files ?? new Dictionary<string, InputFile>()).Select(one => (object)new { raw = Convert.ToBase64String(one.Value.Bytes), filename = one.Value.Name, metadata = new { field = one.Key } }).Prepend(said);
        var message = new Dictionary<string, object?> { ["messageId"] = messageId ?? Guid.NewGuid().ToString(), ["role"] = "ROLE_USER", ["parts"] = parts };
        if (task is not null) message["taskId"] = task.Id;
        else if (contextId is not null) message["contextId"] = contextId;
        var sent = await AskAsync("POST", "/message:send", new { message, configuration = new { returnImmediately = true } }, time).ConfigureAwait(false);
        var now = new AgentTask(this, sent.GetProperty("task"));
        return now.IsSettled ? now : await now.WaitAsync(time).ConfigureAwait(false);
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

    internal Task<T> OpenAsync<T>(string method, string below, object? body, string wanted, Time time, Func<Answer, Task<T>> work) =>
        _area.Line.OpenAsync(method, $"/a2a/{Uri.EscapeDataString(_area.Name)}/{Uri.EscapeDataString(Name)}{below}", new Asked(null, body, new Dictionary<string, string> { ["A2A-Version"] = "1.0", ["Accept"] = wanted, ["Idempotency-Key"] = Guid.NewGuid().ToString() }), time, work);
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
}
