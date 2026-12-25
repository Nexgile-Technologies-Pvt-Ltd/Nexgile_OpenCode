// Maker and reviewer have no right to anything: they read a letter. The workflow looks at the supplier and changes it.
@id("workflow-reads-suppliers")
permit (principal == Workflow::"bank-details", action == Action::"get-supplier", resource);

@id("workflow-changes-bank-accounts")
permit (principal == Workflow::"bank-details", action == Action::"change-iban", resource);
