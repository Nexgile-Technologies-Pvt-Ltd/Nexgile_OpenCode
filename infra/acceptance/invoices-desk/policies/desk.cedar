// The process looks things up, books and files. The agent only reads the papers.
permit (principal == Workflow::"supplier-invoice", action, resource);

// Whoever hands an invoice over does it in their own name, so these people may do what the process does for them.
permit (principal in Role::"accounts", action, resource);
permit (principal in Role::"accounts-lead", action, resource);
