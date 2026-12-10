# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2) replaces this file with its resources.

locals {
  outputs = {
    key_ids         = { for p in var.purposes : p => "stub-key-${var.env}-${p}" }
    replica_key_ids = var.replica_region == null ? {} : { for p in var.purposes : p => "stub-key-${var.env}-${p}-${var.replica_region}" }
  }
}
