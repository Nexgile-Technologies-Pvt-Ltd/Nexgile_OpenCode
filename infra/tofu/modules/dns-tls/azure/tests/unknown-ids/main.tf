# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the CDN's host name). The plan must still know how many of each resource
# there are.

resource "terraform_data" "id" {
  for_each = toset(["cdn"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source            = "../.."
  env               = "staging"
  zone_name         = "staging.example.com"
  certificate_names = ["app.staging.example.com"]
  records           = [{ name = "app", type = "CNAME", values = [local.later["cdn"]] }]
  email = {
    domain = "staging.example.com"
    spf    = "v=spf1 include:_spf.example.net -all"
    dkim   = [{ selector = "s1", value = "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789ABCDEF" }]
  }

  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

# The environment's second zone, whose names join the first one's Front Door.
module "beside" {
  source            = "../.."
  env               = "staging"
  zone_name         = "shown.example.net"
  certificate_names = ["frames.shown.example.net"]
  cdn_shared_with   = [module.this.certificate_ids["app.staging.example.com"]]

  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
