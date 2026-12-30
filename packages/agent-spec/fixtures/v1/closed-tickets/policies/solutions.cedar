// The process looks for a solution that somebody has found before.
permit (
  principal == Workflow::"close-ticket",
  action == Action::"find-solution",
  resource
);
permit (
  principal in Role::"employee",
  action == Action::"find-solution",
  resource
);
