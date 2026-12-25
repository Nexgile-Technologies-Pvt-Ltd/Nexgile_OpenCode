// The clerk may look at an invoice and book its refund. Nothing else is allowed to it, and nothing to anybody else.
permit (
  principal == Agent::"refund-clerk",
  action == Action::"get-invoice",
  resource
);

permit (
  principal == Agent::"refund-clerk",
  action == Action::"book-refund",
  resource
);
