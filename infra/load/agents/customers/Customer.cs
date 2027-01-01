// A program of a customer that asks for refunds all day, with the library of NuGet. What it prints is the same in every language (../customers.ts).
using Nexgile.Runtime;

string Said(string name) => Environment.GetEnvironmentVariable(name)!;

var finance = new NexgileRuntime().Area("finance");
for (var number = 1; !File.Exists(Said("CUSTOMER_STOP")); number++)
{
    var invoice = $"inv-{Said("CUSTOMER_NAME")}-{number}";
    for (var left = 60; left > 0; left--)
    {
        try
        {
            var run = await finance.StartAsync("refund", new { invoiceId = invoice, letter = $"The lamp of {invoice} came broken." }, key: invoice);
            Console.WriteLine($"taken {invoice}");
            var names = new List<string>();
            await foreach (var happened in run.EventsAsync()) names.Add(happened.Name);
            var output = (await run.ResultAsync()).Output;
            Console.WriteLine($"paid {invoice} {output.GetProperty("refundId").GetString()} {names[^1]}");
            break;
        }
        catch (NexgileException error)
        {
            Console.WriteLine($"again {invoice} {error.GetType().Name}: {error.Message}".Replace("\n", " "));
            await Task.Delay(1_000);
        }
    }
    await Task.Delay(int.Parse(Said("CUSTOMER_EVERY_MS")));
}
