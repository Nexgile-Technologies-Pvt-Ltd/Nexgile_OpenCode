permit (
  principal == Agent::"customs-help",
  action in [Action::"search-web", Action::"read-page", Action::"use-browser"],
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"search-web", Action::"read-page", Action::"use-browser"],
  resource
);
