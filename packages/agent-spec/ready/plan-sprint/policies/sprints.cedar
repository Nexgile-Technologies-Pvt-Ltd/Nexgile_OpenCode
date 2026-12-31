// The agents have no tools. The workflows read, and change what a plan needs.
@id("planning-reads")
permit (
  principal == Workflow::"plan-sprint",
  action in [Action::"boards-in-jira", Action::"sprints-in-jira", Action::"sprint-in-jira", Action::"backlog-in-jira", Action::"issues-of-sprint"],
  resource
);
@id("planning-changes")
permit (
  principal == Workflow::"plan-sprint",
  action in [Action::"make-sprint-in-jira", Action::"put-in-sprint", Action::"start-sprint-in-jira"],
  resource
);

// Ending a sprint is another workflow, so that neither can do what the other one does.
@id("ending")
permit (
  principal == Workflow::"end-sprint",
  action in [Action::"boards-in-jira", Action::"sprints-in-jira", Action::"sprint-in-jira", Action::"end-sprint-in-jira"],
  resource
);

// The team takes back what a run has planned: issues go back into the backlog, and a sprint that nobody has started is deleted.
@id("taking-back")
permit (
  principal in Role::"product-team",
  action in [Action::"boards-in-jira", Action::"sprints-in-jira", Action::"issues-of-sprint", Action::"put-in-sprint", Action::"put-back-in-backlog", Action::"delete-sprint-in-jira"],
  resource
);
