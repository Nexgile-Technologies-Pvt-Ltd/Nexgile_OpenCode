// The agent looks up what was sold, and changes nothing.
permit (
  principal == Agent::"turnover",
  action == Action::"list-turnover",
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same right.
permit (
  principal in Role::"employee",
  action == Action::"list-turnover",
  resource
);
