// The workflow looks at the invoice and books the refund. The agent only reads the letter: it has no right to anything.
@id("workflow-reads-invoices")
permit (principal == Workflow::"refund", action == Action::"get-invoice", resource);

@id("workflow-books-refunds")
permit (principal == Workflow::"refund", action == Action::"book-refund", resource);
