// With the program that `openapi-generator -g csharp` makes of the description.
using System.Text.Json;
using Made.Api;
using Made.Client;
using Made.Extensions;
using Made.Model;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

var builder = Host.CreateApplicationBuilder(args);
builder.Logging.ClearProviders();
builder.ConfigureApi(options =>
{
    options.AddTokens(new BearerToken(Environment.GetEnvironmentVariable("NEXGILE_ACCESS_KEY")!));
    options.UseProvider<RateLimitProvider<BearerToken>, BearerToken>();
    options.AddApiHttpClients(client => client.BaseAddress = new Uri(Environment.GetEnvironmentVariable("NEXGILE_ADDRESS")!));
});
using var host = builder.Build();
var runs = host.Services.GetRequiredService<IRunsApi>();
var files = host.Services.GetRequiredService<IFilesApi>();

var what = new RunsStartRequest(new() { ["order"] = Environment.GetEnvironmentVariable("ORDER")! }, package: "client-tests");
var begun = (await runs.RunsStartAsync("finance", "asks", what)).Created()!;
Console.WriteLine($"begun {begun.RunId}");
var run = (await runs.RunsGetAsync("finance", begun.RunId)).Ok()!;
while (run.State != "done")
{
    await Task.Delay(200);
    run = (await runs.RunsGetAsync("finance", begun.RunId)).Ok()!;
}

var listed = new List<string>();
Option<string> after = default;
while (true)
{
    var page = (await runs.RunsListAsync("finance", limit: 2, before: after)).Ok()!;
    listed.AddRange(page.Runs.Select(one => one.Id));
    if (page.Next is null) break;
    after = page.Next;
}

var sent = Enumerable.Range(0, 102_400).Select(at => (byte)(at % 256)).ToArray();
var file = (await files.FilesBeginAsync("finance", "Größe 1.bin", new FileParameter(new MemoryStream(sent)))).Created()!;
using var taken = new MemoryStream();
await (await files.FilesContentAsync("finance", file.Id!)).Ok()!.CopyToAsync(taken);

var refused = (await runs.RunsGetAsync("finance", "00000000-0000-4000-8000-000000000000")).NotFound()!.VarError.Code;
Console.WriteLine(JsonSerializer.Serialize(new { state = run.State, listed, file = file.Name, same = taken.ToArray().SequenceEqual(sent), refused }));
