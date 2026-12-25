// Each helper reads what it is there for, and the agent that asks it needs the same right.
permit (principal == Agent::"payments", action == Action::"find-payments", resource);
permit (principal == Agent::"orders", action == Action::"find-orders", resource);
permit (principal == Agent::"letters", action == Action::"find-letters", resource);
permit (principal == Agent::"clerk", action in [Action::"get-customer", Action::"write-note"], resource);
permit (principal == Agent::"lead", action in [Action::"find-payments", Action::"find-orders", Action::"find-letters", Action::"get-customer", Action::"write-note"], resource);
