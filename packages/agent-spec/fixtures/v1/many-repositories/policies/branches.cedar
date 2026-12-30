// The agent pushes branches of its own. Which repositories and which branches these are, the settings of the area say.
permit (
  principal == Agent::"changer",
  action == Action::"push-branch",
  resource
);
