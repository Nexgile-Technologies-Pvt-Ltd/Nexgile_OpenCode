data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

# A relay in your network has brought it: the file says who may use it.
resource "nexgile_network_system" "orders" {
  name           = "Orders database"
  open_for       = "some"
  repository_ids = [data.nexgile_repository.shop.id]
}
