// The agent only reads what it is given. The workflow reads and changes the ticket.
@id("workflow-reads-tickets")
permit (principal == Workflow::"sort-ticket", action == Action::"get-ticket", resource);

@id("workflow-sorts-tickets")
permit (principal == Workflow::"sort-ticket", action == Action::"set-priority", resource);
