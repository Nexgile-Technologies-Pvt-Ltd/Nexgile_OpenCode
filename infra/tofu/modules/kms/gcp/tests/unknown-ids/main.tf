# Feeds this folder what an environment's first apply feeds it: the private
# subnets, which exist only after apply. This cloud's key store is reached
# through IAM alone and ignores them, so the plan does not need them.

resource "terraform_data" "id" {
  for_each = toset(["subnet-a", "subnet-b"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source        = "../.."
  env           = "staging"
  subnet_ids    = [local.later["subnet-a"], local.later["subnet-b"]]
  allowed_cidrs = ["203.0.113.7/32"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
