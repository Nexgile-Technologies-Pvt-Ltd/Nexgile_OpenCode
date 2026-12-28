permit (
  principal == Agent::"refund-answers",
  action in [Action::"find-rule", Action::"look-into-handbook"],
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"find-rule", Action::"look-into-handbook"],
  resource
);
