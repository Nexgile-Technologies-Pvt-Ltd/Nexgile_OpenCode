// The agent that others may ask reads, and its helper reads less.
permit (principal == Agent::"credit-expert", action in [Action::"get-customer", Action::"find-payments"], resource);
permit (principal == Agent::"payment-reader", action == Action::"find-payments", resource);
// Only the workflow writes into the file of the customer.
permit (principal == Workflow::"check-customer", action == Action::"write-note", resource);
