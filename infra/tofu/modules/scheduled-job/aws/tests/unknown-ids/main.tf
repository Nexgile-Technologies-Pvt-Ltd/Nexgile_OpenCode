# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the subnets, the secrets). The plan must still know how
# many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["private-a", "private-b", "database-backup-url", "bucket"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source     = "../.."
  env        = "staging"
  name       = "backup-dump"
  image      = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/cloud-backup@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  command    = ["bun", "/app/dump-job.js"]
  schedule   = "0 2 * * *"
  subnet_ids = [local.later["private-a"], local.later["private-b"]]
  secret_refs = {
    DATABASE_BACKUP_URL = local.later["database-backup-url"]
  }
  permissions = [{
    sid       = "WriteDumps"
    actions   = ["s3:PutObject"]
    resources = ["arn:aws:s3:::${local.later["bucket"]}/dumps/*"]
  }]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
