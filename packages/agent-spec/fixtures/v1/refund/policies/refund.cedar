// The workflow "refund" looks at the invoice before it decides.
permit (
  principal == Workflow::"refund",
  action == Action::"get-invoice",
  resource
);

// The workflow "refund" may book refunds. Nobody else may.
permit (
  principal == Workflow::"refund",
  action == Action::"book-refund",
  resource
);

// The agent may look at invoices.
permit (
  principal == Agent::"letter-reader",
  action == Action::"get-invoice",
  resource
);
