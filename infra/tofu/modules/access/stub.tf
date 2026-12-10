# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M4) replaces this file with its resources.

locals {
  outputs = {
    operator_role_id     = length(var.operator_principals) > 0 ? "stub-role:${var.env}:operator" : ""
    support_role_id      = length(var.support_principals) > 0 ? "stub-role:${var.env}:support" : ""
    break_glass_alert_id = "stub-alert:${var.env}:break-glass"
  }
}
