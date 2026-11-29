# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2) replaces this file with its resources.

locals {
  outputs = {
    endpoint         = "${local.identifier}.stub.invalid"
    port             = 5432
    admin_secret_ref = "stub-secret:nexgile/${var.env}/POSTGRES_ADMIN"
    ca_bundle        = "stub-ca-bundle"
  }
}
