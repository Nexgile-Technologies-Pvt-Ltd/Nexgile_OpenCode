# Azure implementation of the budgets module (OPS-02 M2): one monthly Cost
# Management budget on the environment's subscription, with a notification per
# alert of the contract (Azure allows five per budget). An email recipient is a
# contact email; the on-call channel (OPS-04) is an Azure Monitor action group,
# given by its resource id. The budget starts on the first day of the month of
# its first apply; later applies leave the start alone.

data "azurerm_subscription" "current" {}

locals {
  # Compared in lower case: Azure ids are not case-sensitive.
  action_group = "^/subscriptions/[^/]+/resourcegroups/[^/]+/providers/microsoft.insights/actiongroups/[^/]+$"
  emails       = [for r in var.alert_recipients : r if can(regex("^[^@ ]+@[^@ ]+$", r))]
  groups       = [for r in var.alert_recipients : r if can(regex(local.action_group, lower(r)))]
}

resource "azurerm_consumption_budget_subscription" "this" {
  name            = "nexgile-${var.env}-monthly"
  subscription_id = data.azurerm_subscription.current.id
  amount          = var.monthly_budget_usd
  time_grain      = "Monthly"

  time_period {
    start_date = formatdate("YYYY-MM-01'T'00:00:00Z", plantimestamp())
  }

  dynamic "notification" {
    for_each = local.alerts
    content {
      enabled        = true
      threshold      = notification.value.percent
      threshold_type = notification.value.kind == "actual" ? "Actual" : "Forecasted"
      operator       = "GreaterThanOrEqualTo"
      contact_emails = local.emails
      contact_groups = local.groups
    }
  }

  lifecycle {
    ignore_changes = [time_period]
    precondition {
      condition     = length(local.emails) + length(local.groups) == length(var.alert_recipients)
      error_message = "On Azure, each alert recipient is an email address or an Azure Monitor action group id (/subscriptions/<s>/resourceGroups/<g>/providers/microsoft.insights/actionGroups/<name>)."
    }
    precondition {
      condition     = length(local.alerts) <= 5
      error_message = "An Azure budget sends at most five alerts: actual_thresholds and forecast_thresholds together list at most five."
    }
  }
}

locals {
  outputs = {}
}
