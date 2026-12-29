permit (
  principal == Agent::"who-waits",
  action == Action::"ask-plant",
  resource
);

permit (
  principal in Role::"employee",
  action == Action::"ask-plant",
  resource
);
