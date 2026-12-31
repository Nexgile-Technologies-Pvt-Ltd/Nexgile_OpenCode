// The workflow reads the issue with which it begins.
permit (
  principal == Workflow::"repair-issue",
  action == Action::"get-issue",
  resource
);

// The agent works on branches of its own. Which repositories and which branches these are, the settings of the area say.
permit (
  principal == Agent::"repairer",
  action in [Action::"open-pull-request", Action::"push-repair", Action::"answer-review"],
  resource
);
