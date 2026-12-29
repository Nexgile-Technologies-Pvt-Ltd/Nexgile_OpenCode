// Whatever stands here is allowed. Everything else is refused.
@id("reminder-get-invoice")
permit (principal == Workflow::"reminder", action == Action::"get-invoice", resource);
