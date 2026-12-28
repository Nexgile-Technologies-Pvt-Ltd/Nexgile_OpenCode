// The help desk looks things up.
permit (
  principal == Agent::"refunds",
  action in [Action::"get-invoice", Action::"find-rules"],
  resource
);

// It books refunds, and a person says yes to each of them.
permit (
  principal == Agent::"refunds",
  action in [Action::"book-refund", Action::"book-large-refund"],
  resource
);
