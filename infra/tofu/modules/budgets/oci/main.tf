# Oracle Cloud implementation of the budgets module (OPS-02 M2): one monthly
# budget on the environment's compartment (budgets live in the tenancy's root
# compartment, hence var.oci.tenancy_id), with one alert rule per alert of the
# contract. OCI budget alerts go to email addresses only, so the on-call channel
# (OPS-04) is given as its email integration address.

locals {
  # Empty without var.oci, so the budget's precondition is what reports it.
  tenancy  = try(var.oci.tenancy_id, "")
  freeform = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
}

resource "oci_budget_budget" "this" {
  compartment_id = local.tenancy
  display_name   = "nexgile-${var.env}-monthly"
  description    = "nexgile ${var.env}: monthly spend of the environment's compartment"
  amount         = var.monthly_budget_usd
  reset_period   = "MONTHLY"
  target_type    = "COMPARTMENT"
  targets        = [try(var.oci.compartment_id, "")]
  freeform_tags  = local.freeform

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
    precondition {
      condition     = alltrue([for r in var.alert_recipients : can(regex("^[^@ ,]+@[^@ ,]+$", r))])
      error_message = "On Oracle Cloud, budget alerts go to email addresses only: give the on-call channel's email integration address."
    }
  }
}

resource "oci_budget_alert_rule" "this" {
  for_each       = { for a in local.alerts : "${a.kind}-${a.percent}" => a }
  budget_id      = oci_budget_budget.this.id
  display_name   = "nexgile-${var.env}-${each.key}"
  type           = each.value.kind == "actual" ? "ACTUAL" : "FORECAST"
  threshold      = each.value.percent
  threshold_type = "PERCENTAGE"
  recipients     = join(",", var.alert_recipients)
  message        = "nexgile ${var.env}: ${each.value.kind} spend reached ${each.value.percent}% of the monthly budget (USD ${each.value.amount_usd})."
  freeform_tags  = local.freeform
}

locals {
  outputs = {}
}
