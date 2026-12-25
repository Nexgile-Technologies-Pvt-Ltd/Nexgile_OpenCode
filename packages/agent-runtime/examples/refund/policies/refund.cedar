// The workflow "refund" may book refunds. Nobody else may, and no agent.
permit (
  principal == Workflow::"refund",
  action == Action::"book-refund",
  resource
);

// The workflow looks at the invoice itself before the rule decides.
permit (
  principal == Workflow::"refund",
  action == Action::"get-invoice",
  resource
);

// The agent may look at the invoices of a customer.
permit (
  principal == Agent::"letter-reader",
  action == Action::"list-invoices",
  resource
);
