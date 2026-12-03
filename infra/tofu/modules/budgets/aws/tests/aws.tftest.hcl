# Tests of the AWS budgets folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {}

variables {
  env                = "staging"
  monthly_budget_usd = 500
  alert_recipients   = ["ops@example.invalid", "arn:aws:sns:us-east-2:111111111111:nexgile-staging-oncall"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_monthly_budget_with_an_alert_per_threshold" {
  command = plan

  assert {
    condition     = aws_budgets_budget.this.limit_amount == "500.00" && aws_budgets_budget.this.time_unit == "MONTHLY" && aws_budgets_budget.this.budget_type == "COST"
    error_message = "A monthly cost budget of monthly_budget_usd."
  }
  assert {
    condition     = length(aws_budgets_budget.this.notification) == 4
    error_message = "Alerts at 50, 80 and 100 percent of actual spend and 100 percent of forecast."
  }
  assert {
    condition     = length([for n in aws_budgets_budget.this.notification : n if n.notification_type == "FORECASTED" && n.threshold == 100]) == 1
    error_message = "One alert at 100 percent of forecast."
  }
  assert {
    condition     = alltrue([for n in aws_budgets_budget.this.notification : n.subscriber_email_addresses == toset(["ops@example.invalid"]) && n.subscriber_sns_topic_arns == toset(["arn:aws:sns:us-east-2:111111111111:nexgile-staging-oncall"])])
    error_message = "Every alert reaches the ops email and the on-call topic."
  }
}

run "a_recipient_that_is_neither_email_nor_topic_is_refused" {
  command = plan
  variables {
    alert_recipients = ["https://hooks.example.invalid/oncall"]
  }
  expect_failures = [aws_budgets_budget.this]
}

run "the_alerts_output_lists_each_threshold_in_dollars" {
  command = apply
  assert {
    condition     = [for a in output.alerts : a.amount_usd] == [250, 400, 500, 500] && aws_budgets_budget.this.name == "nexgile-staging-monthly"
    error_message = "Alerts at 250, 400 and 500 dollars actual and 500 forecast, on the nexgile-<env>-monthly budget."
  }
}
