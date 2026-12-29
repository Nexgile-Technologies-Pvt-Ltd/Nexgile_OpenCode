// Whatever stands here is allowed. Everything else is refused.
@id("damage-open-order")
permit (principal == Workflow::"damage", action == Action::"open-order", resource);
