// The workflow "take-salaries" tells the provider which sums it has found.
permit (
  principal == Workflow::"take-salaries",
  action == Action::"confirm-salaries",
  resource
);
// And it looks whether the provider has taken them.
permit (
  principal == Workflow::"take-salaries",
  action == Action::"get-confirmation",
  resource
);
