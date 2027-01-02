using System.Text.Json;

namespace Nexgile.Runtime;

/// <summary>What can go wrong outside of your program. Whoever wants to catch all of it catches this one. No error holds the access key.</summary>
public class NexgileException : Exception
{
    internal NexgileException(string message, JsonElement details = default) : base(message) => Details = details;

    /// <summary>What the Runtime says of it.</summary>
    public JsonElement Details { get; }

    /// <summary>A word for programs, or null: <c>invalid</c>; of a run <c>no_answer</c>; of a file <c>virus</c>, <c>two_kinds</c>, <c>changed</c>, …</summary>
    public string? Code => Details.Text("code");
}

/// <summary>What is wrong in one field of the input.</summary>
public sealed record WrongField(string Field, string Message, string? Code);

/// <summary>The Runtime has answered, and it is a no. <see cref="Reason"/> is the word to look at, such as <c>input_wrong</c> (docs/agents/starts.md).</summary>
public sealed class RefusedException : NexgileException
{
    internal RefusedException(int status, JsonElement details, TimeSpan? retryAfter = null) : base(Words(status, details), details) => (Status, RetryAfter) = (status, retryAfter);

    public int Status { get; }

    /// <summary>When it can be sent again, or null.</summary>
    public TimeSpan? RetryAfter { get; }

    /// <summary>Null: the code says it all.</summary>
    public string? Reason => ReasonIn(Details);

    public IReadOnlyList<WrongField> Fields => FieldsIn(Details);

    /// <summary>The words of the area for whoever has written the text, or null.</summary>
    public string? Say => Details.Text("say");

    /// <summary>The number of the request, or null. The log of the Runtime has its line under it, so give it to whoever runs the Runtime.</summary>
    public string? RequestId => Details.Text("requestId");

    // over A2A the word stands one level deeper
    private static string? ReasonIn(JsonElement details) => details.Text("reason") ?? details.Items("details").FirstOrDefault().Text("reason");

    private static List<WrongField> FieldsIn(JsonElement details) => details.Items("fields").Select(one => new WrongField(one.Text("field") ?? "", one.Text("message") ?? "", one.Text("code"))).ToList();

    // mostly only the text of an error gets into a log
    private static string NumberIn(int status, JsonElement details) => status >= 500 && details.Text("requestId") is { } number ? $" (request {number})" : "";

    private static string Words(int status, JsonElement details) =>
        $"{status} {ReasonIn(details) ?? details.Text("code")}: {details.Text("message") ?? $"The Runtime has answered {status}."}{NumberIn(status, details)}{string.Concat(FieldsIn(details).Select(one => $"\n  {one.Field}: {one.Message}"))}";
}

/// <summary>There was no answer, also not after some time of trying.</summary>
public sealed class NotReachedException : NexgileException
{
    internal NotReachedException(string message) : base(message) { }
}

/// <summary>The time that the caller gave is over. A run goes on all the same.</summary>
public sealed class TookTooLongException : NexgileException
{
    internal TookTooLongException() : base("It was not done in the time that was given.") { }
}

/// <summary>The run is over without a result: it has failed, was canceled, or was not done in its time.</summary>
public sealed class RunFailedException : NexgileException
{
    internal RunFailedException(string runId, string state, JsonElement problem) : base($"The run {runId} is over with {state}{(problem.Text("code") is { } code ? $": {code}" : "")}.", problem) => (RunId, State) = (runId, state);

    public string RunId { get; }

    /// <summary><c>failed</c>, <c>canceled</c> or <c>overdue</c>.</summary>
    public string State { get; }
}

/// <summary>Somebody has looked into the file, and nobody gets it.</summary>
public sealed class FileRefusedException : NexgileException
{
    internal FileRefusedException(string name, Shapes.FileInfoProblem? problem) : base($"The file {name} was refused: {problem?.Message}", Json.Of(new { code = problem?.Code })) { }
}

/// <summary>A call that is not from the Runtime, or an old one.</summary>
public sealed class WrongSignatureException : NexgileException
{
    internal WrongSignatureException(string message) : base(message) { }
}
