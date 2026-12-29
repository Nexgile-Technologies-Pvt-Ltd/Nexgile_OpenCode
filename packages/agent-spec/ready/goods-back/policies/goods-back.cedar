// Whatever stands here is allowed. Everything else is refused.
@id("goods-back-get-invoice")
permit (principal == Workflow::"goods-back", action == Action::"get-invoice", resource);

@id("goods-back-pay-back")
permit (principal == Workflow::"goods-back", action == Action::"pay-back", resource);
