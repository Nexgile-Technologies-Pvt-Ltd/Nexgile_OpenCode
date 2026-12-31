// An ERP that has an order looked at by the Runtime, over gRPC. ../README.md says how to run it.
//
// It starts a run, follows it, loses the line and goes on, and answers what the run asks, in the name of a person.
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
using Google.Protobuf.WellKnownTypes;
using Grpc.Core;
using Grpc.Net.Client;
using Nexgile.Runtime.V1;

static string Setting(string name, string? usual = null) => Environment.GetEnvironmentVariable(name) ?? usual ?? throw new InvalidOperationException($"{name} is missing");
static Metadata As(string token) => new() { { "authorization", $"Bearer {token}" } };
static DateTime In(int seconds) => DateTime.UtcNow.AddSeconds(seconds);

var (order, area, workflow) = (args[0], Setting("NEXGILE_AREA", "finance"), Setting("NEXGILE_WORKFLOW", "asks"));

// only the authority of the company counts
var trust = new X509ChainPolicy { TrustMode = X509ChainTrustMode.CustomRootTrust, RevocationMode = X509RevocationMode.NoCheck };
trust.CustomTrustStore.ImportFromPemFile(Setting("NEXGILE_CA"));
using var handler = new SocketsHttpHandler { SslOptions = new SslClientAuthenticationOptions { CertificateChainPolicy = trust } };
using var line = GrpcChannel.ForAddress($"https://{Setting("NEXGILE_GRPC")}", new GrpcChannelOptions { HttpHandler = handler });
var (runs, decisions) = (new Runs.RunsClient(line), new Decisions.DecisionsClient(line));
var (erp, person) = (As(Setting("NEXGILE_KEY")), As(Setting("NEXGILE_PERSON")));

// the answer can get lost on the way: with the same key, the same is started once
var input = new Struct { Fields = { ["order"] = Value.ForString(order) } };
var start = new StartRequest { Area = area, Workflow = workflow, Key = $"order-{order}", Input = input };
var started = await runs.StartAsync(start, erp, DateTime.UtcNow.AddSeconds(30));
var again = await runs.StartAsync(start, erp, In(30));
Console.WriteLine($"started {started.IsNew} {again.IsNew} {started.RunId == again.RunId}");

long last = 0;
for (var isOver = false; !isOver;)
{
    using var stop = new CancellationTokenSource(TimeSpan.FromMinutes(10));
    try
    {
        using var events = runs.Follow(new FollowRequest { Area = area, Run = started.RunId, After = last }, erp, cancellationToken: stop.Token);
        await foreach (var one in events.ResponseStream.ReadAllAsync())
        {
            Console.WriteLine($"{one.Number} {one.Type}");
            if (one is { Type: "run.waits", ForWhat: "question" })
            {
                var question = await decisions.GetQuestionAsync(new GetQuestionRequest { Area = area, Question = one.Id }, person, In(30));
                Console.WriteLine($"asks {question.Text}");
                await decisions.AnswerAsync(new AnswerRequest { Area = area, Question = one.Id, Answer = new Struct { Fields = { ["note"] = Value.ForString("It is broken.") } } }, person, In(30));
            }
            // only now: what was not done yet comes again
            last = one.Number;
            // a line can break at any time, and here it does. Nothing of the run ends with it
            if (last == 2) stop.Cancel();
            stop.Token.ThrowIfCancellationRequested();
        }
        isOver = true;
    }
    catch (OperationCanceledException)
    {
        Console.WriteLine($"goes on behind {last}");
    }
    catch (RpcException error) when (error.StatusCode is StatusCode.Cancelled or StatusCode.Unavailable)
    {
        Console.WriteLine($"goes on behind {last}");
        await Task.Delay(1000);
    }
}

var over = await runs.WaitAsync(new WaitRequest { Area = area, Run = started.RunId }, erp, In(60));
Console.WriteLine($"state {over.State}");

try
{
    await runs.StartAsync(new StartRequest { Area = area, Workflow = "nothing", Input = new Struct() }, erp, In(30));
}
catch (RpcException error)
{
    // our code stands beside the status of gRPC, and the sentence is for a person
    Console.WriteLine($"refused {error.StatusCode} {error.Trailers.GetValue("nexgile-code")} {error.Status.Detail}");
}
