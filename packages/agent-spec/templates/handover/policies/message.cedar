// Each department has rights of its own. The front desk sees what was bought, and finance sees what was paid back.
@id("front-desk-lists-invoices")
permit (principal == Agent::"front-desk", action == Action::"list-invoices", resource);

@id("finance-looks-at-the-money")
permit (principal == Agent::"finance-clerk", action in [Action::"get-invoice", Action::"list-refunds"], resource);

// Neither of them books. The workflow does, after the rule.
@id("workflow-reads-the-invoice")
permit (principal == Workflow::"message", action == Action::"get-invoice", resource);

@id("workflow-books-refunds")
permit (principal == Workflow::"message", action == Action::"book-refund", resource);
