// The process asks whether a claim is out, and sends it.
permit (
  principal == Workflow::"claim-delivery",
  action in [Action::"get-claim", Action::"send-claim"],
  resource
);
