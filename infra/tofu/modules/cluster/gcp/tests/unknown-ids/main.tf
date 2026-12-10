# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the network's subnets, the data key, ci-access's deploy
# identity). The plan must still know how many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["subnet-a", "subnet-b", "runner-a", "runner-b", "key", "deployer"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source              = "../.."
  env                 = "staging"
  kubernetes_version  = "1.37"
  subnet_ids          = [local.later["subnet-a"], local.later["subnet-b"]]
  runner_subnet_ids   = [local.later["runner-a"], local.later["runner-b"]]
  kms_key_id          = local.later["key"]
  admin_identities    = ["group:nexgile-staging-admins@example.com"]
  deployer_identities = [local.later["deployer"]]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
