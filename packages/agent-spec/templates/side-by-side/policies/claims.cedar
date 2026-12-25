// The agents only read what they are given. The workflow looks at the invoices and books.
@id("workflow-reads-invoices")
permit (principal == Workflow::"claims", action == Action::"get-invoice", resource);

@id("workflow-books-refunds")
permit (principal == Workflow::"claims", action == Action::"book-refund", resource);
