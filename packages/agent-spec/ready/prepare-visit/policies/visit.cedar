// The agent only reads what it is given. The workflow asks the three systems.
@id("workflow-reads")
permit (
  principal == Workflow::"visit",
  action in [
    Action::"saved-companies", Action::"company", Action::"open-deals", Action::"saved-people", Action::"people-over-there",
    Action::"page-of-company", Action::"address", Action::"way", Action::"map"
  ],
  resource
);

// One credit for a company that nobody has saved. The approval of the action says who has to say yes.
@id("workflow-asks-apollo")
permit (principal == Workflow::"visit", action == Action::"learn-about-company", resource);
