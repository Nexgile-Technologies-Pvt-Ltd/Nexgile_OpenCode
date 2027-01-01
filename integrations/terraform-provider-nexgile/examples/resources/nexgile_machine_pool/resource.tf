data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_machine_pool" "office" {
  name           = "Machines in the office"
  used_by        = "listed"
  repository_ids = [data.nexgile_repository.shop.id]
  when_full      = "cloud"
}
