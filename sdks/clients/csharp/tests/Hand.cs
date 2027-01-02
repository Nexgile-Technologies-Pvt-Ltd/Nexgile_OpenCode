// Does with the library what each step of `sdks/clients/tests.json` says: one JSON object on each line of the input, one on each line of the output.
// The other languages have the same program. `scripts/agent-clients/run.ts` says what comes and looks at what goes back.
using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Nexgile.Runtime;
using Nexgile.Runtime.Shapes;

// with their types in words: the compiler of the .NET SDK 8 takes a `var` for possibly null inside the functions below
ConcurrentDictionary<string, object> kept = new();
ConcurrentDictionary<int, CancellationTokenSource> stops = new();
var utf8 = new UTF8Encoding(false);
Console.SetOut(TextWriter.Synchronized(new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true }));

T Kept<T>(JsonNode with, string name) => (T)kept[(string)with[name]!];

// { "$amount": "1.10" } and the like, as somebody writes them in this language
object? Native(JsonNode? value) => value switch
{
    JsonArray list => list.Select(Native).ToArray(),
    JsonObject { Count: 1 } one when one.First() is { Key: ['$', ..] } said => said.Key switch
    {
        "$amount" => decimal.Parse((string)said.Value!, CultureInfo.InvariantCulture),
        "$time" => DateTimeOffset.Parse((string)said.Value!, CultureInfo.InvariantCulture),
        "$timeWithoutZone" => DateTime.Parse((string)said.Value!, CultureInfo.InvariantCulture),
        "$day" => DateOnly.Parse((string)said.Value!, CultureInfo.InvariantCulture),
        _ => kept[(string)said.Value!],
    },
    JsonObject map => map.ToDictionary(one => one.Key, one => Native(one.Value)),
    _ => value,
};

// the bytes of a made-up file, the same in every language
byte[] MadeUp(JsonNode what) => what["text"] is { } text ? Encoding.UTF8.GetBytes((string)text!) : what["base64"] is { } base64 ? Convert.FromBase64String((string)base64!)
    : Enumerable.Range(0, (int)what["size"]!).Select(index => (byte)(((index * 31) + (index >> 8)) % 251)).ToArray();

string Digest(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

object TaskOf(JsonNode with, AgentTask task)
{
    if (with["as"] is { } name) kept[(string)name!] = task;
    return new { id = task.Id, contextId = task.ContextId, state = task.State, text = task.Text, data = task.Data, question = task.Question, approval = task.Approval, files = task.Files.Select(one => new { name = one.Name, type = one.Type, url = one.Url }) };
}

async Task<List<object>> Some<T>(IAsyncEnumerable<T> lines, JsonNode with, Func<T, object> told)
{
    var all = new List<object>();
    await foreach (var one in lines)
    {
        all.Add(told(one));
        if (all.Count == (int?)with["most"]) break;
    }
    return all;
}

object Told(RunEvent one) => new { name = one.Name, runId = one.RunId, number = one.Number, id = one.Id, data = one.Data };

object Shown(Nexgile.Runtime.Shapes.MemoryResult one) => new { @is = one.Is, key = one.Key, entry = one.Entry is null ? null : new { id = one.Entry.Id, version = one.Entry.Version }, hidden = one.Hidden, why = one.Why, message = one.Message };

Remembered RememberedOf(JsonNode one) => new()
{
    Owner = Native(one["owner"])!, Kind = (string)one["kind"]!, Text = (string)one["text"]!, Key = (string)one["key"]!, Source = (string)one["source"]!, At = (DateTimeOffset?)Native(one["at"]), Until = (DateTimeOffset?)Native(one["until"]),
};

async Task<object?> Does(string what, JsonNode w, CancellationToken token)
{
    string? Text(string name) => (string?)w[name];
    TimeSpan? limit = w["limitMs"] is { } ms ? TimeSpan.FromMilliseconds((int)ms) : null;
    Dictionary<string, object?> Values(string name) => (w[name] as JsonObject ?? []).ToDictionary(one => one.Key, one => (object?)one.Value);
    var headers = (w["headers"] as JsonObject)?.ToDictionary(one => one.Key, one => (string)one.Value!);
    var connections = (w["connections"] as JsonObject)?.ToDictionary(one => one.Key, one => (string)one.Value!);
    switch (what)
    {
        case "open":
        {
            var options = new RuntimeOptions { Proxy = Text("proxy") };
            if (w["patienceMs"] is { } patience) options.Patience = TimeSpan.FromMilliseconds((int)patience);
            if (w["keys"] is JsonArray keys)
            {
                var left = new Queue<string>(keys.Select(one => (string)one!));
                options.AccessKey = _ => new(left.Count > 1 ? left.Dequeue() : left.Peek());
            }
            if (Text("ca") is { } ca) await File.WriteAllTextAsync(options.Certificates = Path.GetTempFileName(), ca, token);
            kept[Text("as")!] = new NexgileRuntime(Text("address"), w["keys"] is null ? Text("accessKey") : null, options).Area(Text("area")!);
            if (options.Certificates is not null) File.Delete(options.Certificates);
            return null;
        }
        case "start":
        {
            var run = await Kept<Area>(w, "on").StartAsync(Text("workflow")!, Native(w["input"]), Text("key"), Text("package"), Text("trigger"), null, headers, connections, token);
            kept[Text("as")!] = run;
            return new { run = run.Id, isNew = run.IsNew };
        }
        case "run": kept[Text("as")!] = Kept<Area>(w, "on").Run(Text("id")!); return null;
        case "info":
        {
            var info = await Kept<Run>(w, "of").InfoAsync(token);
            return new { id = info.Id, state = info.State, workflow = info.Workflow, endedAt = info.EndedAt, connections = info.Connections?.Select(one => new { name = one.Name, key = one.Key, title = one.Title }) };
        }
        case "result":
        {
            var result = await Kept<Run>(w, "of").ResultAsync(limit, token);
            return new { runId = result.RunId, output = result.Output, costUsd = result.CostUsd, values = result.Values };
        }
        case "events": return await Some(Kept<Run>(w, "of").EventsAsync(Text("after") ?? "0", limit, token), w, Told);
        case "files": return (await Kept<Run>(w, "of").FilesAsync(token)).Select(one => new { id = one.Id, name = one.Name });
        case "follow": return await Some(Kept<Area>(w, "on").FollowAsync(after: Text("after"), workflow: Text("workflow"), limit: limit, cancellationToken: token), w, Told);
        case "tell": return await Kept<Area>(w, "on").TellAsync(Text("event")!, Text("key")!, Native(w["value"]), null, token);
        case "runs": return await Some(Kept<Area>(w, "on").RunsAsync(Values("filters"), token), w, one => new { id = one.Id, state = one.State });
        case "starts": return new { starts = (await Kept<Area>(w, "on").StartsAsync(token)).StartsValue.Select(one => new { workflow = one.Workflow }) };
        case "call": return await Kept<Area>(w, "on").CallAsync(Text("operation")!, Values("values"), Native(w["body"]), headers, token);
        case "sendFile":
        {
            using var stream = new MemoryStream(MadeUp(w));
            var far = new Far();
            var sent = await Kept<Area>(w, "on").SendFileAsync(stream, Text("name")!, new SendingFile { Progress = far, GoesOnWith = Text("goesOnWith") }, token);
            kept[Text("as")!] = sent;
            return new { id = sent.Id, name = sent.Info.Name, state = sent.Info.State, far = far.All };
        }
        case "linkFile":
        {
            var sent = await Kept<Area>(w, "on").LinkFileAsync(Text("place")!, Text("path")!, limit, token);
            kept[Text("as")!] = sent;
            return new { id = sent.Id, name = sent.Info.Name, size = sent.Info.Size, state = sent.Info.State, linked = sent.Info.Linked };
        }
        case "fetchFile":
        {
            var bytes = await Kept<Area>(w, "on").FetchFileAsync(Text("id") ?? Kept<SentFile>(w, "file").Id, token);
            return new { size = bytes.Length, digest = Digest(bytes) };
        }
        case "digest": return Digest(MadeUp(w));
        case "send":
        {
            var files = (w["files"] as JsonObject)?.ToDictionary(one => one.Key, one => new InputFile((string)one.Value!["name"]!, MadeUp(one.Value!)));
            var agent = Kept<Area>(w, "on").Agent(Text("agent")!, connections);
            return TaskOf(w, Text("text") is { } text ? await agent.SendAsync(text, Text("messageId"), Text("contextId"), limit, token) : await agent.SendAsync(Native(w["data"])!, files, Text("messageId"), Text("contextId"), limit, token));
        }
        case "begin":
        {
            var agent = Kept<Area>(w, "on").Agent(Text("agent")!);
            var webhook = Text("webhook") is { } address ? new Uri(address) : null;
            return TaskOf(w, Text("text") is { } text ? await agent.BeginAsync(text, webhook, null, Text("contextId"), limit, token) : await agent.BeginAsync(Native(w["data"])!, webhook, null, null, Text("contextId"), limit, token));
        }
        case "task": return TaskOf(w, await Kept<Area>(w, "on").Agent(Text("agent")!).TaskAsync(Text("id")!, token));
        case "answer": return TaskOf(w, await Kept<AgentTask>(w, "of").AnswerAsync(Native(w["data"])!, token));
        case "approve": return TaskOf(w, await Kept<AgentTask>(w, "of").ApproveAsync(token));
        case "refuse": return TaskOf(w, await Kept<AgentTask>(w, "of").RefuseAsync(Text("reason")!, token));
        case "cancel": return TaskOf(w, await Kept<AgentTask>(w, "of").CancelAsync(token));
        case "wait": return TaskOf(w, await Kept<AgentTask>(w, "of").WaitAsync(limit, token));
        case "taskFile": return Encoding.UTF8.GetString(await Kept<Area>(w, "on").Agent(Text("agent")!).FetchFileAsync(Text("url") is { } url ? new TaskFile("x", null, new Uri(url)) : Kept<AgentTask>(w, "of").Files[0], token));
        case "talk": kept[Text("as")!] = Kept<Area>(w, "on").Agent(Text("agent")!).Talk(Text("contextId")); return null;
        case "say": return TaskOf(w, await Kept<Talk>(w, "of").SayAsync(Text("text")!, limit, token));
        case "stream":
        {
            // an answer in pieces: how many came, what they are together, and what counts at the end
            var (answer, pieces) = (Kept<Talk>(w, "of").StreamAsync(Text("text")!, limit: limit), new List<string>());
            await foreach (var piece in answer.WithCancellation(token)) pieces.Add(piece);
            return new { count = pieces.Count, together = string.Concat(pieces), text = answer.Text, task = TaskOf(w, answer.Task!) };
        }
        case "remember": return Shown(await Kept<Area>(w, "on").Memory.PutAsync(RememberedOf(w["entry"]!), token));
        case "rememberAll": return (await Kept<Area>(w, "on").Memory.PutAllAsync(w["entries"]!.AsArray().Select(one => RememberedOf(one!)), token)).Select(Shown);
        case "entries":
        {
            var (memory, filters) = (Kept<Area>(w, "on").Memory, w["filters"]);
            return await Some(memory.EntriesAsync(Native(w["owner"]), (string?)filters?["kind"], (string?)filters?["source"], (string?)filters?["key"], (string?)filters?["from"], token), w,
                one => new { id = one.Id, version = one.Version, owner = one.Owner, text = one.Text, kind = one.Kind, source = one.Source, key = one.Key, at = one.At, by = one.By, agent = one.Agent is null ? null : new { package = one.Agent.Package, agent = one.Agent.Agent } });
        }
        case "find":
        {
            var found = await Kept<Area>(w, "on").Memory.FindAsync(Text("search")!, Native(w["owner"]), (int?)w["filters"]?["limit"], (string?)w["filters"]?["from"], token);
            return new { entries = found.Entries.Select(one => new { id = one.Id, text = one.Text, found = one.Found, source = one.Source }), more = found.More, without = found.Without };
        }
        case "entry":
        {
            var one = await Kept<Area>(w, "on").Memory.GetAsync(Text("id")!, token);
            return new { id = one.Id, version = one.Version, text = one.Text, versions = one.Versions.Select(before => new { version = before.Version, text = before.Text, by = before.By, program = before.Program }) };
        }
        case "change":
        {
            var (entry, to) = (w["entry"]!, w["to"]!);
            return Shown(await Kept<Area>(w, "on").Memory.ChangeAsync((string)entry["id"]!, (long)entry["version"]!, (string?)to["text"], (string?)to["kind"], (DateTimeOffset?)Native(to["at"]), token));
        }
        case "forget": await Kept<Area>(w, "on").Memory.DeleteAsync(Text("id")!, token); return null;
        case "webhook":
        {
            var given = new Dictionary<string, string>(headers!, StringComparer.OrdinalIgnoreCase);
            return Webhook.Check(Encoding.UTF8.GetBytes(Text("body")!), given.GetValueOrDefault, w["secrets"]!.AsArray().Select(one => (string)one!), DateTimeOffset.FromUnixTimeSeconds((long)w["now"]!));
        }
        // checks for a model of one's own. With goesOn the program goes on without them, and what it heard then is kept
        case "guard":
        {
            var said = new ConcurrentQueue<string>();
            kept[$"heard-{Text("as")}"] = said;
            kept[Text("as")!] = Kept<Area>(w, "on").Guard(w["policies"]!.AsArray().Select(one => (string)one!).ToList(), w["goesOn"] is null ? null : error => said.Enqueue(error.GetType().Name.Replace("Exception", "")), limit);
            return null;
        }
        case "heard": return kept[$"heard-{Text("of")}"];
        case "check":
        {
            var guard = Kept<Guard>(w, "of");
            var (more, onlyReads) = (w["more"]?.Deserialize<GuardRequest>(), (bool?)w["more"]?["onlyReads"] ?? false);
            return Text("what") switch
            {
                "prompt" when w["messages"] is { } messages => await guard.PromptAsync(messages.Deserialize<List<GuardRequestMessages>>()!, more, token),
                "prompt" => await guard.PromptAsync(Text("text")!, more, token),
                "toolCall" => await guard.ToolCallAsync(Text("name")!, Native(w["values"])!, onlyReads, more, token),
                "toolAnswer" => await guard.ToolAnswerAsync(Text("name")!, w["answer"], onlyReads, more, token),
                "reply" => await guard.ReplyAsync(Text("text")!, more, token),
                _ => await guard.RestoreAsync(w["value"]!, more!, token),
            };
        }
        // everything that somebody could write into a log
        case "show": return string.Join('\n', w["of"]!.AsArray().Select(name => $"{kept[(string)name!]}\n{JsonSerializer.Serialize(kept[(string)name!])}"));
        case "stop": await stops[(int)w["number"]!].CancelAsync(); return null;
        default: throw new NotSupportedException(what);
    }
}

object Failed(Exception error)
{
    var kind = error switch { NexgileException => error.GetType().Name.Replace("Exception", "").Replace("Nexgile", "NexgileError"), OperationCanceledException => "Stopped", ArgumentException or InvalidOperationException => "WrongUse", _ => "Unknown" };
    var (no, run) = (error as RefusedException, error as RunFailedException);
    return new
    {
        kind, status = no?.Status, reason = no?.Reason, code = (error as NexgileException)?.Code, say = no?.Say, state = run?.State, runId = run?.RunId, message = error.Message, text = error.ToString(),
        requestId = no?.RequestId, retryAfterMs = no?.RetryAfter?.TotalMilliseconds, fields = no?.Fields.Select(one => new { field = one.Field, message = one.Message, code = one.Code }),
    };
}

async Task Answer(JsonNode step)
{
    var n = (int)step["n"]!;
    object answer;
    try
    {
        answer = new { n, gives = await Does((string)step["do"]!, step["with"] ?? new JsonObject(), stops[n].Token) };
    }
    catch (Exception error)
    {
        answer = new { n, fails = Failed(error) };
    }
    Console.WriteLine(JsonSerializer.Serialize(answer));
}

using var input = new StreamReader(Console.OpenStandardInput(), utf8);
while (await input.ReadLineAsync() is { } line)
{
    var step = JsonNode.Parse(line)!;
    stops[(int)step["n"]!] = new CancellationTokenSource();
    _ = Task.Run(() => Answer(step));
}

/// <summary>Hears each piece at once, in its order. <see cref="Progress{T}"/> tells it later, by another thread.</summary>
internal sealed class Far : IProgress<FileOnItsWay>
{
    public List<long> All { get; } = [];

    public void Report(FileOnItsWay value) => All.Add(value.Sent);
}
