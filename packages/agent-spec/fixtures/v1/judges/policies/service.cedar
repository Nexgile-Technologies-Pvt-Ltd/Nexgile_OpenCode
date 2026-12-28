// The agent looks at the invoice and at the customer. It changes nothing.
permit (principal == Agent::"letters", action in [Action::"get-invoice", Action::"get-customer"], resource);
