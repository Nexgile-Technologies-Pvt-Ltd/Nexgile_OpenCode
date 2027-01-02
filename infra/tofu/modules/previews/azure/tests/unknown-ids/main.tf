# Feeds this folder what an installation's first apply feeds it: a custom domain
# and a Private Link Service that exist only after apply. The plan must still
# know what it will make.

resource "terraform_data" "made" {}

module "this" {
  source            = "../.."
  env               = "custabc12"
  domain            = "shop-previews.example"
  certificate_id    = terraform_data.made.id
  api_origin_url    = "https://api-origin.nexgile.shop.example"
  api_load_balancer = { id = terraform_data.made.id }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}
