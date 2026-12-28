permit (principal == Workflow::"move-delivery", action == Action::"delivery", resource);

permit (principal == Workflow::"move-delivery", action == Action::"prices-of-day", resource);

permit (principal == Workflow::"move-delivery", action == Action::"stops-of-day", resource);

permit (principal == Workflow::"move-delivery", action == Action::"note-of-driver", resource);

permit (principal == Workflow::"move-delivery", action == Action::"move-delivery", resource);

permit (principal == Workflow::"move-delivery", action == Action::"write-note", resource);

permit (principal == Workflow::"move-delivery", action == Action::"cancel-move", resource);
