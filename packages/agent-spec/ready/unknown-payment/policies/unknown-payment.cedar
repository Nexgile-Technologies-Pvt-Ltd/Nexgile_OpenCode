// Whatever stands here is allowed. Everything else is refused.
@id("unknown-payment-open-case")
permit (principal == Workflow::"unknown-payment", action == Action::"open-case", resource);
