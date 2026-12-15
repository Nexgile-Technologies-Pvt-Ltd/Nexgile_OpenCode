# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation replaces this file with its resources.

locals {
  outputs = {
    job_id              = local.identifier
    job_cluster_id      = "stub-cluster:${var.env}"
    identity            = "stub-identity:${local.identifier}"
    secret_reader       = "stub-identity:${local.identifier}-exec"
    network_identity    = "stub-network:${local.identifier}"
    starter_permissions = []
    log_id              = "/nexgile/${var.env}/${var.name}"
  }
}
