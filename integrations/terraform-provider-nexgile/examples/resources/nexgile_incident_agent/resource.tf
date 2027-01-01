data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_incident_agent" "shop" {
  name           = "Looks into the shop"
  project_ids    = ["01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10"]
  repository_ids = [data.nexgile_repository.shop.id]
  tools          = ["alertmanager"]
  severities     = ["critical"]
  time_zone      = "Europe/Zurich"
  budget_usd     = 5
  tell           = "webhook"
  address        = var.chat_address
}
