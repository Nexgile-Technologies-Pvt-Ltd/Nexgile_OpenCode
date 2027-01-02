# Feeds this folder what an installation's first apply feeds it: a zone that
# exists only after apply. The plan must still know how many records there are.

resource "terraform_data" "zone" {}

module "this" {
  source    = "../.."
  env       = "custabc12"
  domain    = "nexgile.shop.example"
  zone_name = "nexgile.shop.example"
  # jsondecode(jsonencode()) forgets that a computed id is not null.
  zone_id = jsondecode(jsonencode(terraform_data.zone.id))
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}
