# Tests of the Oracle Cloud budgets folder (OPS-02 M2) on a mocked provider.

mock_provider "oci" {}

variables {
  env                = "staging"
  monthly_budget_usd = 500
  alert_recipients   = ["ops@example.invalid", "oncall@example.invalid"]
  oci                = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_monthly_budget_with_a_rule_per_threshold" {
  command = plan
  assert {
    condition     = oci_budget_budget.this.amount == 500 && oci_budget_budget.this.reset_period == "MONTHLY" && oci_budget_budget.this.compartment_id == "ocid1.tenancy.oc1..aaaaaaaatenancy" && oci_budget_budget.this.targets == tolist(["ocid1.compartment.oc1..aaaaaaaastaging"])
    error_message = "One monthly budget in the tenancy, on the environment's compartment."
  }
  assert {
    condition     = toset([for r in oci_budget_alert_rule.this : "${r.type} ${r.threshold}"]) == toset(["ACTUAL 50", "ACTUAL 80", "ACTUAL 100", "FORECAST 100"])
    error_message = "A rule per actual and forecast threshold."
  }
  assert {
    condition     = alltrue([for r in oci_budget_alert_rule.this : r.recipients == "ops@example.invalid,oncall@example.invalid" && r.threshold_type == "PERCENTAGE"])
    error_message = "Every rule goes to every recipient."
  }
}

run "a_recipient_that_is_not_an_email_is_refused" {
  command = plan
  variables {
    alert_recipients = ["ocid1.onstopic.oc1.iad.oncall"]
  }
  expect_failures = [oci_budget_budget.this]
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [oci_budget_budget.this]
}

run "the_alerts_output_lists_each_threshold_in_dollars" {
  command = apply
  assert {
    condition     = output.alerts[1] == { kind = "actual", percent = 80, amount_usd = 400 } && length(output.alerts) == 4
    error_message = "alerts lists each threshold in dollars."
  }
}
