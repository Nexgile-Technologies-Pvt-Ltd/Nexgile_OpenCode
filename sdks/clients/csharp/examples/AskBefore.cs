// A program with a model of its own asks before and after: a prompt, a tool call, the answer of the tool and the reply of the model (docs/agents/checks-for-programs.md).
using Nexgile.Runtime;

public static class AskBefore
{
    public static async Task RunAsync()
    {
        var guard = new NexgileRuntime().Area("finance").Guard(["shop"]);
        var asked = await guard.PromptAsync(
            "My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?",
            new() { Talk = "chat-7" });
        Console.WriteLine($"{asked.Result} {asked.Text}");

        var call = await guard.ToolCallAsync("pay",
            new { amount = 4800, to = "AT61 1904 3002 3457 3201" },
            more: new() { Talk = "chat-7" });
        Console.WriteLine($"{call.Result} {call.Ask}");

        var found = await guard.ToolAnswerAsync("find_payment",
            new { to = "Kim Schneider", state = "sent" },
            more: new() { Talk = "chat-7" });
        Console.WriteLine($"{found.Result} {found.Tool}");

        var reply = await guard.ReplyAsync(
            "Dear [person 1], your money is on its way.",
            new() { Talk = "chat-7" });
        Console.WriteLine($"{reply.Result} {reply.Text}");

        // all of it for one question
        if (asked.Result is "go_on" or "changed")
            Console.WriteLine((await guard.ReplyAsync(await MyModel(asked.Text!), new() { Talk = "chat-7" })).Text);
        else
            Console.WriteLine(asked.Says ?? asked.Ask!.Question);
    }

    /// <summary>The model of the program would stand here.</summary>
    private static Task<string> MyModel(string text) => Task.FromResult($"You wrote: {text}");
}
