permit (
  principal == Agent::"rules-of-the-company",
  action == Action::"search-company",
  resource
);

permit (
  principal == Workflow::"look-up",
  action == Action::"search-service",
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"search-company", Action::"search-service"],
  resource
);
