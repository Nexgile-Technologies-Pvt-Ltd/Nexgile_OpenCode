# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the keys). The plan must still know how many of each resource
# there are.

resource "terraform_data" "id" {
  for_each = toset(["data", "backups"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source         = "../.."
  env            = "staging"
  replica_region = "us-west-2"
  buckets = {
    objects = {
      versioning = true
      kms_key_id = local.later["data"]
      lifecycle  = { noncurrent_expire_days = 35 }
      cors       = [{ allowed_methods = ["PUT"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    exports = {
      versioning = false
      kms_key_id = local.later["data"]
      lifecycle  = { expire_days = 8 }
      cors       = [{ allowed_methods = ["PUT", "GET"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    web-static = { versioning = true, kms_key_id = local.later["data"] }
    web-frames = { versioning = true, kms_key_id = local.later["data"] }
    backups    = { versioning = true, kms_key_id = local.later["backups"] }
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
