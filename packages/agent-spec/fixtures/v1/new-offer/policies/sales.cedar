// The workflow saves the draft. No agent writes into the system of the sales team.
permit (principal == Workflow::"new-offer", action == Action::"save-offer", resource);
