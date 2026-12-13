# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the data key, ci-access's launch-status and drift roles).
# The plan must still know how many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["data-key", "launch-status", "drift"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source                = "../.."
  env                   = "staging"
  cluster_id            = "nexgile-staging"
  operator_principals   = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_NexgileOperator_*"]
  support_principals    = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_NexgileSupport_*"]
  launch_status_role_id = local.later["launch-status"]
  drift_role_id         = local.later["drift"]
  alert_recipients      = ["ops@example.com"]
  data_key_id           = local.later["data-key"]
  database_id           = "nexgile-staging-postgres"
  restore_buckets       = ["nexgile-staging-objects"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
