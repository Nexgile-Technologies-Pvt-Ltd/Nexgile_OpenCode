// Each helper sees one thing, and the lead needs the same rights, because a helper never does more than the agent that asks it.
// Nobody in the team may book money: only the workflow does, after the rules.
@id("lead-lets-helpers-read")
permit (principal == Agent::"case-lead", action in [Action::"get-customer", Action::"list-invoices", Action::"list-refunds"], resource);

@id("customer-file-reads-the-customer")
permit (principal == Agent::"customer-file", action == Action::"get-customer", resource);

@id("purchases-lists-invoices")
permit (principal == Agent::"purchases", action == Action::"list-invoices", resource);

@id("money-back-lists-refunds")
permit (principal == Agent::"money-back", action == Action::"list-refunds", resource);

@id("workflow-reads-the-invoice")
permit (principal == Workflow::"goodwill", action == Action::"get-invoice", resource);

@id("workflow-books-goodwill")
permit (principal == Workflow::"goodwill", action == Action::"book-refund", resource);
