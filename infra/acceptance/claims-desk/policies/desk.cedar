// The process looks into the archive, and sends the letter. The agent only reads.
permit (
  principal == Workflow::"claim-delivery",
  action in [Action::"find-letter", Action::"send-letter"],
  resource
);
