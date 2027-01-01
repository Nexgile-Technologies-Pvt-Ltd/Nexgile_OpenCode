# Nexgile.Runtime for .NET

Start runs of a Nexgile Agent Runtime, wait for them and follow them. It needs .NET 8 or later, and nothing else.

```sh
dotnet add package Nexgile.Runtime
export NEXGILE_RUNTIME=https://agents.acme.example NEXGILE_ACCESS_KEY=nxr_…
```

<!-- in the repository -->
It is not on NuGet yet. Until then, take it from a checkout of this repository: `dotnet pack -c Release -o ~/packages ~/nexgile/sdks/clients/csharp/src`, and then `dotnet add package Nexgile.Runtime --version 0.0.0 --source ~/packages` in the folder of your program.
<!-- end -->

```csharp
var finance = new NexgileRuntime().Area("finance");
var run = await finance.StartAsync("refund", Letter, key: "letter-104");
await foreach (var happened in run.EventsAsync()) Console.WriteLine(happened.Name);
Console.WriteLine((await run.ResultAsync()).Output);
```

[The guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md) says what the key is for, what the library does by itself when a line breaks, what can go wrong, and how to try it on your machine. Four programs stand in [the folder `examples`](examples): a letter goes in and what was done about it comes out (`Refund.cs`), what went wrong with files and calls (`More.cs`), a conversation in the name of a person (`HelpDesk.cs`), and what a CRM knows for the next case (`Remember.cs`). Put one of them beside your `Program.cs`, write `await Refund.RunAsync();` into that, and call `dotnet run`. [What each one needs](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md#try-it-on-your-machine).

<!-- in the repository -->
```sh
dotnet run --project examples refund       # and also: more, helpdesk, remember
```
<!-- end -->

One `NexgileRuntime` serves a whole program, such as a singleton of ASP.NET. Every method takes a `CancellationToken`.

What goes in is any object that `System.Text.Json` can write, with the names in it as they are. What a run brings out is a `JsonElement`: `output.GetProperty("refundId").GetString()`, or `output.Deserialize<Refunded>()` with a record of yours.

## What went wrong

```csharp
try
{
    var run = await Finance.StartAsync("refund", letter, key);
    return (await run.ResultAsync(TimeSpan.FromMinutes(10))).Output;
}
catch (RefusedException no)
{
    Console.WriteLine($"{no.Reason}: {string.Join(", ", no.Fields)}");
}
catch (RunFailedException run)
{
    Console.WriteLine($"{run.RunId} {run.State} {run.Code}");
}
catch (TookTooLongException)
{
    Console.WriteLine("It goes on. Ask again later, with the same key.");
}
```

## Files

```csharp
var photo = await Finance.SendFileAsync(file);
Console.WriteLine($"{photo.Id} {photo.Info.State}");
Console.WriteLine($"{(await Finance.FetchFileAsync(photo.Id)).Length} bytes");
```

`photo` stands in the input of a start as it is: `Finance.StartAsync("claim", new { photo })`.

A file that is larger than the area takes stays where it is: `await Finance.LinkFileAsync("plans", "Hall 2/measurements.csv")` hands in a link to it, when the area knows that system under the name `plans`.

## What agents remember

An administrator makes an access key of the kind **Program for the memory** for this, which can do nothing else. The same `Key` of the same `Source` is the same entry, however often you send it.

```csharp
var sent = await finance.Memory.PutAsync(new Remembered { Owner = new { customer = "cus-1001" }, Kind = "agreement", Text = "30 days to pay", Key = "crm-8817", Source = "CRM" });
Console.WriteLine(sent.Is);

// all that has changed since yesterday, also thousands
foreach (var one in await finance.Memory.PutAllAsync(Crm)) Console.WriteLine($"{one.Key} {one.Is} {one.Message}");

// what is remembered about a customer
await foreach (var entry in finance.Memory.EntriesAsync(new { customer = "cus-1001" })) Console.WriteLine($"{entry.Text} from {entry.Source}");

// a correction
var found = (await finance.Memory.FindAsync("how many days to pay", new { customer = "cus-1001" })).Entries[0];
await finance.Memory.ChangeAsync(found.Id, found.Version, text: "14 days to pay");
```

An entry that is not kept is no error: `Is` says `refused`, and `Why` and `Message` say the reason.

## The ends of all your runs

```csharp
await foreach (var happened in Finance.FollowAsync(["run.done", "run.failed"], after: last, limit: TimeSpan.FromSeconds(1)))
{
    Console.WriteLine($"{happened.RunId} {happened.Name}");
    last = happened.Id;
}
```

Without `limit` it goes on until its `CancellationToken` ends it.

## A call of the Runtime

```csharp
private static int OnCall(byte[] body, Func<string, string?> header, string secret)
{
    try
    {
        var said = Webhook.Check(body, header, secret);
        Console.WriteLine($"{said.GetProperty("type")} {said.GetProperty("data")}");
        return 204;
    }
    catch (WrongSignatureException)
    {
        return 401;
    }
}
```

`header` gives a header by its name. In ASP.NET: `name => request.Headers[name]`.

Apache License 2.0.

## Checks for a model of your own

A program with a model of its own can have each text and each call of a tool looked at, before and after, with the rules of your company. An administrator writes the policy and makes the key: [how it works](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/checks-for-programs.md).

```csharp
var guard = new NexgileRuntime().Area("finance").Guard(["shop"]);
var asked = await guard.PromptAsync(
    "My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?",
    new() { Talk = "chat-7" });

if (asked.Result is "go_on" or "changed")
    Console.WriteLine((await guard.ReplyAsync(await MyModel(asked.Text!), new() { Talk = "chat-7" })).Text);
else
    Console.WriteLine(asked.Says ?? asked.Ask!.Question);
```

`changed` means: go on with what stands in the answer. While the Runtime is away this raises an error, so nothing goes on unchecked, unless you give `Guard(["shop"], whenAway: …)`. The whole talk with a call of a tool is `examples/AskBefore.cs`.
