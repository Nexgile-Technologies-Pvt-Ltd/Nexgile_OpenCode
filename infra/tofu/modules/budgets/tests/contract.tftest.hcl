# Contract tests of the budgets module (OPS-02 M1): no cloud account needed.
# A missing monthly_budget_usd is refused before any test runs (no default);
# scripts/__tests__/tofu-modules.test.ts checks that with `tofu plan`.

variables {
  env                = "staging"
  monthly_budget_usd = 500
  alert_recipients   = ["ops@example.invalid", "oncall-channel"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "alerts_at_50_80_100_actual_and_100_forecast" {
  command = plan

  assert {
    condition = output.alerts == [
      { kind = "actual", percent = 50, amount_usd = 250 },
      { kind = "actual", percent = 80, amount_usd = 400 },
      { kind = "actual", percent = 100, amount_usd = 500 },
      { kind = "forecast", percent = 100, amount_usd = 500 },
    ]
    error_message = "Default alerts are 50, 80 and 100 percent of actual and 100 percent of forecast."
  }
}

run "thresholds_are_sorted" {
  command = plan
  variables {
    actual_thresholds = [100, 120, 50]
  }

  assert {
    condition     = [for a in output.alerts : a.percent if a.kind == "actual"] == [50, 100, 120]
    error_message = "Actual thresholds must be sorted."
  }
}

run "zero_budget_is_refused" {
  command = plan
  variables {
    monthly_budget_usd = 0
  }
  expect_failures = [var.monthly_budget_usd]
}

run "negative_budget_is_refused" {
  command = plan
  variables {
    monthly_budget_usd = -10
  }
  expect_failures = [var.monthly_budget_usd]
}

run "thresholds_without_100_are_refused" {
  command = plan
  variables {
    actual_thresholds = [50, 80]
  }
  expect_failures = [var.actual_thresholds]
}

run "no_recipient_is_refused" {
  command = plan
  variables {
    alert_recipients = []
  }
  expect_failures = [var.alert_recipients]
}

run "a_conformance_run_says_conformance" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = local.conformance && local.tags["nexgile:env"] == "conformance"
    error_message = "An OPS-17 conformance run (env conf<run>) tags its resources nexgile:env = conformance."
  }
}

run "a_conformance_env_without_its_run_is_refused" {
  command = plan
  variables {
    env = "conf"
  }
  expect_failures = [var.env]
}

run "a_conformance_env_longer_than_production_is_refused" {
  command = plan
  variables {
    env = "conformance"
  }
  expect_failures = [var.env]
}
