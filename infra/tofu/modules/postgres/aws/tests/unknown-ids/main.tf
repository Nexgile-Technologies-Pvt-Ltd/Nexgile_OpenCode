# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (api-service's security group, the network's subnets, the
# data key). The plan must still know how many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["subnet-a", "subnet-b", "client", "key"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source        = "../.."
  env           = "staging"
  instance_size = "db.m7g.large"
  storage_gb    = 50
  kms_key_id    = local.later["key"]
  subnet_ids    = [local.later["subnet-a"], local.later["subnet-b"]]
  allowed_from  = [local.later["client"]]
  backup_region = "us-west-2"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
