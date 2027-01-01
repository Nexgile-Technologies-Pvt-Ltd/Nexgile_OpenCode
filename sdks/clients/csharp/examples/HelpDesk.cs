// A program talks with the help desk in the name of a person. NEXGILE_ACCESS_KEY is a token of the sign-in service for that person here.
using Nexgile.Runtime;

public static class HelpDesk
{
    public static async Task RunAsync()
    {
        var desk = new NexgileRuntime().Area("finance").Agent("refunds").Talk();
        var answer = desk.StreamAsync("Is inv-1011 paid?");
        await foreach (var piece in answer) Console.Write(piece);
        Console.WriteLine($" {answer.Task?.State}");

        var said = await desk.SayAsync("Then please refund it.");
        if (said.Approval is { } approval)
        {
            Console.WriteLine($"It asks for a yes: {approval.GetProperty("action")} {approval.GetProperty("amount")}");
            said = await said.RefuseAsync("Please send the parcel once more.");
        }
        Console.WriteLine(said.Text);
    }
}
