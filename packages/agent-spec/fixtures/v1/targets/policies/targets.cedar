// The agent asks questions about the approved tables. Which rows somebody sees stands at each table.
permit (
  principal == Agent::"targets",
  action == Action::"ask-targets",
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same right.
permit (principal, action == Action::"ask-targets", resource)
when { principal in Role::"sales-de" || principal in Role::"finance-lead" };
