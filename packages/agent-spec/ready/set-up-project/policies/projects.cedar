// The agent has no tools. The workflows read, and make what a plan needs.
@id("setting-up-reads")
permit (
  principal == Workflow::"set-up",
  action in [Action::"templates", Action::"template-in-asana", Action::"projects-in-asana", Action::"work-in-asana", Action::"people-in-asana", Action::"boards-in-trello", Action::"cards-in-trello", Action::"board-in-trello"],
  resource
);
@id("setting-up-makes")
permit (
  principal == Workflow::"set-up",
  action in [Action::"make-project-in-asana", Action::"add-work-in-asana", Action::"let-in-asana", Action::"make-board-in-trello", Action::"make-label-in-trello", Action::"add-card-in-trello", Action::"let-in-trello"],
  resource
);

// What was made can be put away again, and nothing is deleted.
@id("putting-away")
permit (
  principal == Workflow::"put-away",
  action in [Action::"work-in-asana", Action::"cards-in-trello", Action::"projects-in-asana", Action::"boards-in-trello", Action::"put-away-in-asana", Action::"put-away-in-trello"],
  resource
);

// Whoever works with projects takes back what a run has made: a project is put away or opened again, and work or a label that was made by mistake goes.
@id("taking-back")
permit (
  principal in Role::"project-team",
  action in [Action::"projects-in-asana", Action::"work-in-asana", Action::"people-in-asana", Action::"boards-in-trello", Action::"board-in-trello", Action::"cards-in-trello", Action::"put-away-in-asana", Action::"open-again-in-asana", Action::"take-out-in-asana", Action::"delete-work-in-asana", Action::"put-away-in-trello", Action::"open-again-in-trello", Action::"take-out-in-trello", Action::"delete-card-in-trello", Action::"delete-label-in-trello"],
  resource
);
