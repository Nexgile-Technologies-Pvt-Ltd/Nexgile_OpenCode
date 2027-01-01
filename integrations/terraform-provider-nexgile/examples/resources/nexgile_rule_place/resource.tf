data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_rule_set" "careful" {
  name = "Careful"
  rules = {
    mode = "ask"
  }
}

resource "nexgile_rule_place" "shop" {
  set_id   = nexgile_rule_set.careful.id
  place    = "repository"
  place_id = data.nexgile_repository.shop.id
}
