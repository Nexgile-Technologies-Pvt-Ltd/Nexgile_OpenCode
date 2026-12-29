// A letter goes in, and what was done about it comes out (docs/agents/program-libraries.md says how to try it).
using Nexgile.Runtime;

public static class Refund
{
    private static readonly object Letter = new { letterId = "letter-104", customerId = "cus-1001", letter = "The chairs of the invoice inv-1001 came broken. Please pay me my money back." };

    public static async Task RunAsync()
    {
        var finance = new NexgileRuntime().Area("finance");
        var run = await finance.StartAsync("refund", Letter, key: "letter-104");
        await foreach (var happened in run.EventsAsync()) Console.WriteLine(happened.Name);
        Console.WriteLine((await run.ResultAsync()).Output);
    }
}
