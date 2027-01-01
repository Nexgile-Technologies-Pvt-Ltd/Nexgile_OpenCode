// The agent looks into the contracts, and asks about customers and invoices. Which rows somebody sees stands at each table.
permit (
  principal == Agent::"papers",
  action in [Action::"find-papers", Action::"ask-customers"],
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same right.
permit (principal, action in [Action::"find-papers", Action::"ask-customers"], resource)
when {
  principal in Role::"sales-de" ||
  principal in Role::"finance-lead"
};

// The people of the care team read contracts. Which customer a document names, they do not hear.
permit (principal, action == Action::"find-papers", resource)
when { principal in Role::"care" };
