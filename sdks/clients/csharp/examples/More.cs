// What a program needs besides the first six lines: a no of the Runtime, files, the ends of all its runs, and a call of the Runtime.
using System.Text;
using System.Text.Json;
using Nexgile.Runtime;

public static class More
{
    private static readonly Area Finance = new NexgileRuntime().Area("finance");

    // what went wrong
    private static async Task<JsonElement?> RefundAsync(object letter, string key)
    {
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
        return null;
    }

    // a call of the Runtime, in the web server of your choice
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

    public static async Task RunAsync()
    {
        Console.WriteLine(await RefundAsync(new { letterId = "letter-105" }, "letter-105"));

        // a file
        var file = Path.Combine(Directory.CreateTempSubdirectory().FullName, "photo.txt");
        await File.WriteAllTextAsync(file, "a picture of a broken chair");
        var photo = await Finance.SendFileAsync(file);
        Console.WriteLine($"{photo.Id} {photo.Info.State}");
        Console.WriteLine($"{(await Finance.FetchFileAsync(photo.Id)).Length} bytes");

        // the ends of all runs that this key has started. A real program has no limit here, and keeps the last id
        string? last = null;
        try
        {
            await foreach (var happened in Finance.FollowAsync(["run.done", "run.failed"], after: last, limit: TimeSpan.FromSeconds(1)))
            {
                Console.WriteLine($"{happened.RunId} {happened.Name}");
                last = happened.Id;
            }
        }
        catch (TookTooLongException)
        {
            Console.WriteLine("Nothing more for a second");
        }

        var headers = new Dictionary<string, string?> { ["webhook-id"] = "call_1", ["webhook-timestamp"] = $"{DateTimeOffset.UtcNow.ToUnixTimeSeconds()}", ["webhook-signature"] = "v1,bm90IG91cnM=" };
        Console.WriteLine(OnCall(Encoding.UTF8.GetBytes("""{"type":"run.done"}"""), headers.GetValueOrDefault, "made up for this example alone"));
    }
}
