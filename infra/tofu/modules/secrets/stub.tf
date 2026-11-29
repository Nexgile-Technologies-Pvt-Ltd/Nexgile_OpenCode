# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2) replaces this file with its resources.

locals {
  outputs = {
    secret_refs = { for n in var.names : n => "stub-secret:${local.secret_paths[n]}" }
  }
}
