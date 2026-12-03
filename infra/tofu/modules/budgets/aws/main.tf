# AWS implementation of the budgets module (OPS-02 M2): one monthly cost budget
# for the account (each environment has its own account), with a notification
# per alert of the contract. A recipient with an @ is an email address; one that
# starts with arn:aws:sns: is the on-call channel's topic (OPS-04).

locals {
  emails     = [for r in var.alert_recipients : r if strcontains(r, "@")]
  sns_topics = [for r in var.alert_recipients : r if startswith(r, "arn:aws:sns:")]
}

resource "aws_budgets_budget" "this" {
  name         = "nexgile-${var.env}-monthly"
  budget_type  = "COST"
  limit_amount = format("%.2f", var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  tags         = local.tags

  dynamic "notification" {
    for_each = local.alerts
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value.percent
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value.kind == "actual" ? "ACTUAL" : "FORECASTED"
      subscriber_email_addresses = local.emails
      subscriber_sns_topic_arns  = local.sns_topics
    }
  }

  lifecycle {
    precondition {
      condition     = length(local.emails) + length(local.sns_topics) == length(var.alert_recipients)
      error_message = "On AWS, each alert recipient is an email address or an SNS topic ARN (arn:aws:sns:...)."
    }
  }
}

locals {
  outputs = {}
}
