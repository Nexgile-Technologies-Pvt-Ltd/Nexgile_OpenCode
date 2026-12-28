// The process reads the order and the price book. It changes nothing.
permit (
  principal == Workflow::"price-order",
  action in [Action::"get-order", Action::"list-prices"],
  resource
);
