# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the cluster, the subnets, object-storage's role, the
# origin certificate, the secrets). The plan must still know how many of each
# resource there are.

resource "terraform_data" "id" {
  for_each = toset(["cluster", "private-a", "private-b", "runner-a", "runner-b", "role", "certificate", "database-url", "tls-cert", "tls-key", "caller"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source                      = "../.."
  env                         = "staging"
  cluster_id                  = local.later["cluster"]
  image                       = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu                         = 1
  memory_mb                   = 2048
  min_instances               = 1
  max_instances               = 4
  subnet_ids                  = [local.later["private-a"], local.later["private-b"]]
  internal_allowed_subnet_ids = [local.later["runner-a"], local.later["runner-b"]]
  identity                    = { id = local.later["role"] }
  origin_host_name            = "api-origin.staging.example.com"
  certificate_id              = local.later["certificate"]
  secret_refs = {
    DATABASE_URL = { ref = local.later["database-url"] }
  }
  internal_tls = { cert_ref = local.later["tls-cert"], key_ref = local.later["tls-key"] }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

# A service that is not public, called by another one's security group.
module "internal" {
  source          = "../.."
  env             = "staging"
  name            = "knowledge-extract"
  cluster_id      = local.later["cluster"]
  image           = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/knowledge-extract@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu             = 0.5
  memory_mb       = 1024
  min_instances   = 1
  max_instances   = 2
  subnet_ids      = [local.later["private-a"], local.later["private-b"]]
  public          = false
  allowed_callers = [local.later["caller"]]
  internet_egress = false
  database_access = false
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
