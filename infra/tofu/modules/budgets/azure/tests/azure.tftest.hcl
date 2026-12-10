# Tests of the Azure budgets folder (OPS-02 M2) on a mocked provider.

mock_provider "azurerm" {
  mock_data "azurerm_subscription" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222"
    }
  }
}

variables {
  env                = "staging"
  monthly_budget_usd = 500
  alert_recipients   = ["ops@example.invalid", "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-ops/providers/microsoft.insights/actionGroups/oncall"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_monthly_budget_with_a_notification_per_threshold" {
  command = plan
  assert {
    condition     = azurerm_consumption_budget_subscription.this.amount == 500 && azurerm_consumption_budget_subscription.this.time_grain == "Monthly" && azurerm_consumption_budget_subscription.this.subscription_id == "/subscriptions/22222222-2222-2222-2222-222222222222"
    error_message = "One monthly budget of the given amount on the environment's subscription."
  }
  assert {
    condition     = toset([for n in azurerm_consumption_budget_subscription.this.notification : "${n.threshold_type} ${n.threshold}"]) == toset(["Actual 50", "Actual 80", "Actual 100", "Forecasted 100"])
    error_message = "A notification per actual and forecast threshold."
  }
  assert {
    condition     = alltrue([for n in azurerm_consumption_budget_subscription.this.notification : n.contact_emails == tolist(["ops@example.invalid"]) && length(n.contact_groups) == 1])
    error_message = "Every notification goes to the email address and the on-call action group."
  }
  assert {
    condition     = endswith(one(azurerm_consumption_budget_subscription.this.time_period).start_date, "-01T00:00:00Z")
    error_message = "The budget starts on the first day of a month."
  }
}

run "a_recipient_that_is_neither_email_nor_action_group_is_refused" {
  command = plan
  variables {
    alert_recipients = ["projects/nexgile-ops/topics/oncall"]
  }
  expect_failures = [azurerm_consumption_budget_subscription.this]
}

run "more_than_five_alerts_are_refused" {
  command = plan
  variables {
    actual_thresholds = [25, 50, 75, 90, 100]
  }
  expect_failures = [azurerm_consumption_budget_subscription.this]
}

run "the_alerts_output_lists_each_threshold_in_dollars" {
  command = apply
  assert {
    condition     = output.alerts[1] == { kind = "actual", percent = 80, amount_usd = 400 } && length(output.alerts) == 4
    error_message = "alerts lists each threshold in dollars."
  }
}
