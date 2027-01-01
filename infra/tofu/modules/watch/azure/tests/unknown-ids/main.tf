# Feeds this folder what an installation's first apply feeds it: a certificate
# that exists only after apply. The plan must still know what it will make.

resource "terraform_data" "certificate" {}

module "this" {
  source              = "../.."
  env                 = "custabc12"
  alert_recipients    = ["it@shop.example"]
  app_host            = "app.nexgile.shop.example"
  cdn_certificate_id  = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/customDomains/${terraform_data.certificate.id}"
  database_id         = "nexgile-custabc12-postgres"
  database_storage_gb = 50
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}
