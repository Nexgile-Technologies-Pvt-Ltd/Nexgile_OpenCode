// dotnet run --project examples refund
await (args.FirstOrDefault() switch
{
    "refund" => Refund.RunAsync(),
    "helpdesk" => HelpDesk.RunAsync(),
    "more" => More.RunAsync(),
    "remember" => Remember.RunAsync(),
    "guard" => AskBefore.RunAsync(),
    _ => throw new ArgumentException("Which one? refund, helpdesk, more, remember or guard"),
});
