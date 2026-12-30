// The workflow "price-check" asks the suppliers, and puts the price into the order when three of them have said yes.
permit (
  principal == Workflow::"price-check",
  action in [Action::"get-order", Action::"set-price", Action::"clear-price"],
  resource
);

// The workflow "drawing" releases the drawing of an order when the customer has said yes.
permit (
  principal == Workflow::"drawing",
  action in [Action::"get-order", Action::"release-drawing", Action::"clear-price"],
  resource
);
