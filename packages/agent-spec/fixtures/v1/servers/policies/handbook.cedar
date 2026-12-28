// The agent looks into the handbook, and answers in the way the shop writes.
permit (
  principal == Agent::"answers",
  action in [Action::"search-pages", Action::"handbook-page", Action::"house-style"],
  resource
);
