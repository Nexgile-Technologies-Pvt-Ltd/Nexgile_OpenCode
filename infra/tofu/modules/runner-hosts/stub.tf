# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (modules/runner-hosts/<provider>/, OPS-11 M2, once D2 names
# the provider) replaces this file with its resources and its own
# local.outputs.

locals {
  outputs = {
    host_pool_id         = "stub-${var.env}-runner-hosts"
    runtime_class_name   = var.runtime.runtime_class
    runner_identity      = "stub-identity:${var.env}:runner"
    volume_storage_class = "stub-${var.env}-encrypted-snapshots"
  }
}
