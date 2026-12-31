data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_chat_room" "shop" {
  name          = "shop"
  repository_id = data.nexgile_repository.shop.id
  who           = "editors"
}
