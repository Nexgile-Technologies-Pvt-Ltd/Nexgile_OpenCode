# The ops environment of Nexgile's own deployment (D2: AWS, us-east-2).
cloud         = "aws"
region        = "us-east-2"
backup_region = "us-west-2"
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "ops"
}

# Staging only until it is tested (Aryan, 2026-12-15): no separate ops account
# yet, so this environment is applied in nexgile-staging. Its trail records
# that account alone (no Organization trail to delegate), and the nightly drift
# check, whose state readers need a GitHub provider of their own, stays off.
# Both go back to their defaults when ops gets its own account.
organization_trail = false
drift_environments = []
