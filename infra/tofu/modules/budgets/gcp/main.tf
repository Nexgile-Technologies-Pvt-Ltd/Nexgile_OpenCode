# Google Cloud implementation of the budgets module (OPS-02 M2): one monthly
# Cloud Billing budget for the environment's project, on the billing account the
# project uses, with a threshold rule per alert of the contract. An email
# recipient becomes a monitoring notification channel; a recipient
# projects/<p>/topics/<t> is the on-call channel's Pub/Sub topic (OPS-04).

data "google_project" "current" {}

locals {
  emails = [for r in var.alert_recipients : r if strcontains(r, "@")]
  topics = [for r in var.alert_recipients : r if can(regex("^projects/[^/]+/topics/[^/]+$", r))]
}

resource "google_monitoring_notification_channel" "email" {
  for_each     = toset(local.emails)
  display_name = "nexgile ${var.env} budget: ${each.key}"
  type         = "email"
  labels = {
    email_address = each.key
  }
}

resource "google_billing_budget" "this" {
  billing_account = data.google_project.current.billing_account
  display_name    = "nexgile-${var.env}-monthly"

  budget_filter {
    projects        = ["projects/${data.google_project.current.number}"]
    calendar_period = "MONTH"
  }

  amount {
    specified_amount {
      currency_code = "USD"
      units         = tostring(floor(var.monthly_budget_usd))
    }
  }

  dynamic "threshold_rules" {
    for_each = local.alerts
    content {
      threshold_percent = threshold_rules.value.percent / 100
      spend_basis       = threshold_rules.value.kind == "actual" ? "CURRENT_SPEND" : "FORECASTED_SPEND"
    }
  }

  all_updates_rule {
    monitoring_notification_channels = [for c in google_monitoring_notification_channel.email : c.id]
    pubsub_topic                     = length(local.topics) > 0 ? local.topics[0] : null
    disable_default_iam_recipients   = true
  }

  lifecycle {
    precondition {
      condition     = length(local.emails) + length(local.topics) == length(var.alert_recipients) && length(local.topics) <= 1
      error_message = "On Google Cloud, each alert recipient is an email address or one Pub/Sub topic (projects/<p>/topics/<t>)."
    }
  }
}

locals {
  outputs = {}
}
