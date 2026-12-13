# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M4) replaces this file with its resources.

locals {
  outputs = {
    deploy_role_id        = "stub-role:${var.env}:deploy"
    deploy_principal_id   = "stub-principal:${var.env}:deploy"
    launch_status_role_id = "stub-role:${var.env}:launch-status"
    dr_drill_role_id      = local.dr_drill ? "stub-role:${var.env}:dr-drill" : ""
    drift_role_id         = "stub-role:${var.env}:drift"
  }
}
