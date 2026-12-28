// The process reads deliveries. It changes nothing.
permit (
  principal == Workflow::"late-delivery",
  action in [Action::"get-delivery", Action::"list-deliveries"],
  resource
);
