// What a CRM knows, for the next case of every agent of the area. Sent again it changes nothing (docs/agents/memory.md).
using Nexgile.Runtime;

public static class Remember
{
    private static readonly Remembered[] Crm =
    [
        new() { Owner = new { customer = "cus-1001" }, Kind = "contact", Text = "Kim Example is the one to call", Key = "crm-8818", Source = "CRM" },
        new() { Owner = new { customer = "cus-1002" }, Kind = "agreement", Text = "Deliveries go to the back door", Key = "crm-9001", Source = "CRM", At = new DateTimeOffset(2026, 11, 2, 0, 0, 0, TimeSpan.Zero) },
    ];

    public static async Task RunAsync()
    {
        var finance = new NexgileRuntime().Area("finance");
        var sent = await finance.Memory.PutAsync(new Remembered { Owner = new { customer = "cus-1001" }, Kind = "agreement", Text = "30 days to pay", Key = "crm-8817", Source = "CRM" });
        Console.WriteLine(sent.Is);

        // all that has changed since yesterday, also thousands
        foreach (var one in await finance.Memory.PutAllAsync(Crm)) Console.WriteLine($"{one.Key} {one.Is} {one.Message}");

        // what is remembered about a customer
        await foreach (var entry in finance.Memory.EntriesAsync(new { customer = "cus-1001" })) Console.WriteLine($"{entry.Text} from {entry.Source}");

        // a correction
        var found = (await finance.Memory.FindAsync("how many days to pay", new { customer = "cus-1001" })).Entries[0];
        await finance.Memory.ChangeAsync(found.Id, found.Version, text: "14 days to pay");
    }
}
