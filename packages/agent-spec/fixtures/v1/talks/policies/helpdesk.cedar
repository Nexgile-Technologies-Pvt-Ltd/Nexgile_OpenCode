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

// In a conversation it works for the person who talks with it, so that person needs the same rights.
permit (
  principal in Role::"employee",
  action in [Action::"get-invoice", Action::"find-rules", Action::"book-refund", Action::"book-large-refund"],
  resource
);

// Whoever answers letters looks into the rules, and does nothing else.
permit (
  principal == Agent::"letters",
  action == Action::"find-rules",
  resource
);
