// The agents look at invoices, and "clerk" may take a mark away.
permit (principal == Agent::"reader", action == Action::"find-invoices", resource);
permit (principal == Agent::"clerk", action in [Action::"get-invoice", Action::"unmark-invoice"], resource);

// The workflows mark invoices and send letters.
permit (principal == Workflow::"complaint", action in [Action::"mark-invoice", Action::"unmark-invoice"], resource);
permit (principal == Workflow::"send-answer", action == Action::"send-letter", resource);
