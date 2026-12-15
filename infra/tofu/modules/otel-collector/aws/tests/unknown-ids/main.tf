# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the cluster, the secrets). The plan must still know how
# many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["cluster", "otlp-token", "metrics-token", "internal-tls-cert"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source     = "../.."
  env        = "staging"
  cluster_id = local.later["cluster"]
  secret_refs = {
    otlp_token        = local.later["otlp-token"]
    metrics_token     = local.later["metrics-token"]
    internal_tls_cert = local.later["internal-tls-cert"]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
