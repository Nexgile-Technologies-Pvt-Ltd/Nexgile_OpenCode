permit (principal == Workflow::"follow-up", action == Action::"open-tasks", resource);

permit (principal == Workflow::"follow-up", action == Action::"one-task", resource);

permit (principal == Workflow::"follow-up", action == Action::"add-task", resource);

permit (principal == Workflow::"follow-up", action == Action::"tick-off", resource);
