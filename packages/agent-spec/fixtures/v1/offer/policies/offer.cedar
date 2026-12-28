// The workflow "offer" looks at an offer, and plans it when the customer has said yes.
permit (
  principal == Workflow::"offer",
  action in [Action::"get-offer", Action::"accept-offer"],
  resource
);

// The workflow "month-report" reads the numbers of a month and publishes its report.
permit (
  principal == Workflow::"month-report",
  action in [Action::"get-report", Action::"publish-report"],
  resource
);
