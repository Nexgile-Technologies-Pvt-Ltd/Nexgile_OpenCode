data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_environment" "shop" {
  repository_id  = data.nexgile_repository.shop.id
  folder         = "backend"
  resource_class = "large"
  time_zone      = "Europe/Zurich"
}
