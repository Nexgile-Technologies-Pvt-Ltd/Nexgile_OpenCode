// The agent asks questions about the approved tables. Which rows somebody sees stands at each table.
permit (
  principal == Agent::"figures",
  action == Action::"ask-figures",
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same right.
permit (principal, action == Action::"ask-figures", resource)
when {
  principal in Role::"sales-de" ||
  principal in Role::"sales-at" ||
  principal in Role::"sales-person" ||
  principal in Role::"finance-lead" ||
  principal in Role::"care"
};
