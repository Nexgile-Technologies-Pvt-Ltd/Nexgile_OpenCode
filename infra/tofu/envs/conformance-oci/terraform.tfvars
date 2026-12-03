# The Oracle Cloud conformance run (OPS-17). The workflow passes each run's own
# values as variables: run, expires_at, the account's ids, admin_identities,
# monthly_budget_usd and alert_recipients (repository variables).
cloud = "oci"
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "conformance"
}
