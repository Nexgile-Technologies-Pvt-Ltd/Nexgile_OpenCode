# Provider-neutral part of the budgets module: which alerts fire at which
# amount. Every provider implementation keeps this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  alerts = concat(
    [for t in sort([for t in var.actual_thresholds : format("%08.2f", t)]) : { kind = "actual", percent = tonumber(t), amount_usd = var.monthly_budget_usd * tonumber(t) / 100 }],
    [for t in sort([for t in var.forecast_thresholds : format("%08.2f", t)]) : { kind = "forecast", percent = tonumber(t), amount_usd = var.monthly_budget_usd * tonumber(t) / 100 }],
  )

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "budgets"
  })
}
