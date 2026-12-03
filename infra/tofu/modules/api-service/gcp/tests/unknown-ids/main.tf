# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the private and runner subnets, object-storage's identity,
# the secrets). The plan must still know how many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["subnet-a", "subnet-b", "runners", "identity", "database", "operator", "cert", "key"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source        = "../.."
  env           = "staging"
  cluster_id    = "nexgile-staging"
  image         = "us-central1-docker.pkg.dev/nexgile-staging/nexgile-staging/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu           = 1
  memory_mb     = 2048
  min_instances = 1
  max_instances = 4
  subnet_ids    = [local.later["subnet-a"], local.later["subnet-b"]]
  identity      = { id = local.later["identity"] }
  secret_refs = {
    DATABASE_URL            = { ref = local.later["database"] }
    PLATFORM_OPERATOR_TOKEN = { ref = local.later["operator"] }
  }
  internal_allowed_subnet_ids = [local.later["runners"]]
  internal_tls = {
    cert_ref = local.later["cert"]
    key_ref  = local.later["key"]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
