# Feeds this folder what an installation's first apply feeds it: a certificate, a
# load balancer and an origin that exist only after apply. The plan must still
# know what it will make.

resource "terraform_data" "made" {}

module "this" {
  source            = "../.."
  env               = "custabc12"
  domain            = "shop-previews.example"
  certificate_id    = "arn:aws:acm:us-east-1:111111111111:certificate/${terraform_data.made.id}"
  api_origin_url    = "https://api-origin.nexgile.shop.example"
  api_load_balancer = { id = terraform_data.made.id }
  api_cdn_origin_id = terraform_data.made.id
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}
