# Tests of the Google Cloud budgets folder (OPS-02 M2) on a mocked provider.

mock_provider "google" {
  mock_data "google_project" {
    defaults = {
      number          = "123456789012"
      billing_account = "000000-AAAAAA-BBBBBB"
    }
  }
}

variables {
  env                = "staging"
  monthly_budget_usd = 500
  alert_recipients   = ["ops@example.invalid", "projects/nexgile-ops/topics/oncall"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_monthly_budget_with_a_rule_per_threshold" {
  command = plan
  assert {
    condition     = google_billing_budget.this.billing_account == "000000-AAAAAA-BBBBBB" && google_billing_budget.this.amount[0].specified_amount[0].units == "500"
    error_message = "A monthly budget of monthly_budget_usd on the project's billing account."
  }
  assert {
    condition     = length(google_billing_budget.this.threshold_rules) == 4 && length([for r in google_billing_budget.this.threshold_rules : r if r.spend_basis == "FORECASTED_SPEND"]) == 1
    error_message = "Alerts at 50, 80 and 100 percent of actual spend and 100 percent of forecast."
  }
  assert {
    condition     = google_billing_budget.this.all_updates_rule[0].pubsub_topic == "projects/nexgile-ops/topics/oncall" && length(google_monitoring_notification_channel.email) == 1
    error_message = "Alerts reach the ops email and the on-call topic."
  }
}

run "a_recipient_that_is_neither_email_nor_topic_is_refused" {
  command = plan
  variables {
    alert_recipients = ["https://hooks.example.invalid/oncall"]
  }
  expect_failures = [google_billing_budget.this]
}

run "the_alerts_output_lists_each_threshold_in_dollars" {
  command = apply
  assert {
    condition     = [for a in output.alerts : a.amount_usd] == [250, 400, 500, 500]
    error_message = "Alerts at 250, 400 and 500 dollars actual and 500 forecast."
  }
}
