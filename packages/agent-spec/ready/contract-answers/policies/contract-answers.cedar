// Whatever stands here is allowed. Everything else is refused.
@id("contract-reader-search-documents")
permit (principal == Agent::"contract-reader", action == Action::"search-documents", resource);
