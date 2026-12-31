using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Nexgile.Runtime.Shapes;

namespace Nexgile.Runtime;

/// <summary>
/// Checks before and after a model of your own (docs/agents/checks-for-programs.md): <c>finance.Guard(["shop"])</c> asks before a text goes to your model, and
/// before its answer goes to a person or a tool. Beside a text can stand, as <c>new() { Talk = "chat-7" }</c>: <c>Talk</c>, your number of the talk, or <c>Map</c>,
/// what a policy gave to keep it by yourself; the <c>Language</c> of the sentences; and <c>Yes</c>, that of a person.
/// </summary>
public sealed class Guard
{
    private static readonly JsonSerializerOptions Given = new(Json.Options) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    private readonly Area _area;

    private readonly Action<NexgileException>? _whenAway;
    private readonly TimeSpan _limit;

    internal Guard(Area area, IReadOnlyList<string> policies, Action<NexgileException>? whenAway, TimeSpan? limit) =>
        (_area, Policies, _whenAway, _limit) = (area, policies, whenAway, limit ?? TimeSpan.FromSeconds(10));

    public IReadOnlyList<string> Policies { get; }

    public override string ToString() => $"Guard({string.Join(", ", Policies)})";

    /// <summary>What goes to the model.</summary>
    public Task<GuardAnswer> PromptAsync(string text, GuardRequest? more = null, CancellationToken cancellationToken = default) =>
        AskAsync<GuardAnswer>("guard.ask", (more ?? new()) with { Kind = "prompt", Text = text }, cancellationToken);

    /// <summary>The same with the messages of the talk.</summary>
    public Task<GuardAnswer> PromptAsync(IReadOnlyList<GuardRequestMessages> messages, GuardRequest? more = null, CancellationToken cancellationToken = default) =>
        AskAsync<GuardAnswer>("guard.ask", (more ?? new()) with { Kind = "prompt", Messages = messages }, cancellationToken);

    /// <summary>
    /// What the model wants a tool to do. Call the tool only after <c>go_on</c> or <c>changed</c>, and with <c>Tool.Values</c> of the answer. <paramref name="onlyReads"/>:
    /// the tool changes nothing.
    /// </summary>
    public Task<GuardAnswer> ToolCallAsync(string name, object values, bool onlyReads = false, GuardRequest? more = null, CancellationToken cancellationToken = default) =>
        AskAsync<GuardAnswer>("guard.ask", (more ?? new()) with { Kind = "tool_call", Tool = new() { Name = name, Values = Json.Of(values).Deserialize<Dictionary<string, JsonElement>>(), OnlyReads = onlyReads } }, cancellationToken);

    /// <summary>What a tool has answered, before the model reads it.</summary>
    public Task<GuardAnswer> ToolAnswerAsync(string name, object? answer, bool onlyReads = false, GuardRequest? more = null, CancellationToken cancellationToken = default) =>
        AskAsync<GuardAnswer>("guard.ask", (more ?? new()) with { Kind = "tool_answer", Tool = new() { Name = name, Answer = Json.Of(answer), OnlyReads = onlyReads } }, cancellationToken);

    /// <summary>
    /// What the model has written, before a person reads it. The true values are put back, unless <c>Restore</c> is false. While it is still written, ask with
    /// <c>IsBeginning</c>, and show the text of the answer.
    /// </summary>
    public Task<GuardAnswer> ReplyAsync(string text, GuardRequest? more = null, CancellationToken cancellationToken = default) =>
        AskAsync<GuardAnswer>("guard.ask", (more ?? new()) with { Kind = "reply", Text = text, Restore = more?.Restore ?? true }, cancellationToken);

    /// <summary>Puts the true values back, in a text or in the fields of a value, and looks at nothing. <paramref name="more"/> names the talk or the map.</summary>
    public Task<GuardRestored> RestoreAsync(object value, GuardRequest more, CancellationToken cancellationToken = default) =>
        AskAsync<GuardRestored>("guard.restore", new { value, talk = more?.Talk, map = more?.Map }, cancellationToken);

    private async Task<T> AskAsync<T>(string operation, object said, CancellationToken cancellationToken)
    {
        var body = JsonSerializer.SerializeToNode(said, Given)!.AsObject();
        body["policies"] = JsonSerializer.SerializeToNode(Policies);
        try
        {
            return await _area.AskAsync<T>(operation, null, new Time(_limit, cancellationToken), body).ConfigureAwait(false);
        }
        catch (NexgileException error) when (_whenAway is not null && error is NotReachedException or TookTooLongException or RefusedException { Status: >= 500 })
        {
            _whenAway(error);
            (body["result"], body["call"], body["gaps"]) = ("go_on", "", new JsonArray("not_checked"));
            foreach (var none in new[] { "found", "notPutBack", "policies" }) body[none] = new JsonArray();
            return body.Deserialize<T>(Json.Options)!;
        }
    }
}
