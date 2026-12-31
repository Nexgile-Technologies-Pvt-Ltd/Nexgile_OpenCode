// The agent may look at the open invoices, and nobody may change one here.
permit (
  principal == Agent::"payment-planner",
  action == Action::"list-invoices",
  resource
);
