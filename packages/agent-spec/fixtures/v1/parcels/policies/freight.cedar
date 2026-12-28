// The agent asks the freight company, and orders another day.
permit (
  principal == Agent::"dispatcher",
  action in [Action::"ask-freight", Action::"move-delivery"],
  resource
);

// The workflow looks up the shipment, and the check after an order does it too.
permit (principal, action == Action::"get-shipment", resource);
