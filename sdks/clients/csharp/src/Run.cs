using System.Text.Json;
using Nexgile.Runtime.Shapes;

namespace Nexgile.Runtime;

/// <summary>What a run has brought out. <c>Values</c> is <c>shown</c>, or why there is no output: <c>hidden</c>, <c>other_person</c>, <c>conversation</c>, <c>deleted</c>, <c>too_large</c>.</summary>
public sealed record Result(string RunId, JsonElement Output, string CostUsd, string Values);

/// <summary>
/// Something that happened in a run: <c>run.done</c>, <c>run.failed</c>, <c>run.waits</c>, <c>step.done</c>, … New names can come, so leave out what you do not
/// know. <c>Id</c> is where to go on after it.
/// </summary>
public sealed record RunEvent(string Name, string RunId, long Number, DateTimeOffset At, JsonElement Data, string Id)
{
    /// <summary>The name and what stands in front, for an area whose Runtime gives the plain record (docs/agents/programs.md).</summary>
    internal static (string Name, JsonElement Data) Named(JsonElement data)
    {
        var said = data.GetProperty("event");
        var (type, result) = (said.Text("type")!, said.Text("result"));
        var what = type.Split('.')[0];
        (string Name, object Words) made = type switch
        {
            "run.finished" when result == "done" => ("run.done", new { result }),
            "run.finished" => ("run.failed", new { result, code = said.Get("problem")?.Text("code") }),
            "approval.asked" or "question.asked" => ("run.waits", new { @for = what, id = said.Text($"{what}Id"), until = said.Text("deadline") }),
            "approval.decided" => (type, new { id = said.Text("approvalId"), result }),
            "step.finished" => ($"step.{result}", new { step = said.Text("step") }),
            _ => (type, said.Text("step") is { } step ? new { step } : new { }),
        };
        return (made.Name, Json.Of(data.EnumerateObject().Concat(Json.Of(made.Words).EnumerateObject()).GroupBy(one => one.Name).ToDictionary(one => one.Key, one => one.Last().Value)));
    }
}

/// <summary>A run that was started. Nothing is asked before a method is called.</summary>
public sealed class Run
{
    private readonly Area _area;

    internal Run(Area area, string id, Started? started) => (_area, Id, Started) = (area, id, started);

    public string Id { get; }

    /// <summary>What the start has answered, such as <c>WaitsFor</c> when a budget lets it wait. Null for a run that was started before.</summary>
    public Started? Started { get; }

    /// <summary>False: this case, or this key, had its run before.</summary>
    public bool IsNew => Started?.IsNew == true;

    public override string ToString() => $"Run({Id})";

    public Task<RunInfo> InfoAsync(CancellationToken cancellationToken = default) => _area.AskAsync<RunInfo>("runs.get", new() { ["run"] = Id }, new Time(null, cancellationToken));

    public async Task<IReadOnlyList<RunFile>> FilesAsync(CancellationToken cancellationToken = default) => (await _area.AskAsync<RunFiles>("runs.files", new() { ["run"] = Id }, new Time(null, cancellationToken)).ConfigureAwait(false)).Files;

    /// <summary>Each event once and in its order, also over a line that breaks, until the run is over.</summary>
    public IAsyncEnumerable<RunEvent> EventsAsync(string after = "0", TimeSpan? limit = null, CancellationToken cancellationToken = default) => EventsAsync(after, new Time(limit, cancellationToken));

    private IAsyncEnumerable<RunEvent> EventsAsync(string after, Time time) => _area.EventsAsync(_area.Way("runs.events", new() { ["run"] = Id }), Id, after, time);

    /// <summary>Waits until the run is over and gives what it has brought out. <see cref="RunFailedException"/> when there is nothing, <see cref="TookTooLongException"/> after <paramref name="limit"/>.</summary>
    public async Task<Result> ResultAsync(TimeSpan? limit = null, CancellationToken cancellationToken = default)
    {
        var time = new Time(limit, cancellationToken);
        var info = await InfoAsync(cancellationToken).ConfigureAwait(false);
        // the end of a run stands behind all that has happened until now. Of one that is over it is among the last
        foreach (var after in new[] { Math.Max(0, info.Events - (info.EndedAt is null ? 1 : 100)), 0 }.Distinct())
        {
            await foreach (var one in EventsAsync($"{after}", time).ConfigureAwait(false))
            {
                var said = one.Data.GetProperty("event");
                if (said.Text("type") != "run.finished") continue;
                if (said.Text("result") != "done") throw new RunFailedException(Id, said.Text("result")!, said.Get("problem") ?? default);
                return new Result(Id, said.Get("output") ?? Json.Of(null), said.Text("costUsd") ?? "0", one.Data.Text("values") ?? "shown");
            }
        }
        throw new RunFailedException(Id, info.State, Json.Of(new { code = "record_deleted" }));
    }
}
