// The agent looks at the invoice. It changes nothing.
permit (principal == Agent::"letters", action == Action::"get-invoice", resource);
