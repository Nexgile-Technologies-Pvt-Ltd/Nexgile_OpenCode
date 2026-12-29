// The agent and its workers read parts and stock. They change nothing.
permit (
  principal == Agent::"offer-writer",
  action in [Action::"get-part", Action::"get-stock"],
  resource
);
