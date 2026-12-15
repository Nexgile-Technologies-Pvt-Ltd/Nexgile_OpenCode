# Contract tests of the access module (OPS-02 step 8): no cloud account needed.

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
  cluster_id            = "nexgile-staging"
  operator_principals   = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_NexgileOperator_*"]
  support_principals    = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_NexgileSupport_*"]
  alert_recipients      = ["ops@example.com"]
  data_key_id           = "data-key"
  database_id           = "nexgile-staging-postgres"
  launch_status_role_id = "launch-status-role"
  drift_role_id         = "drift-role"
}

run "operators_start_admin_commands_and_the_launch_status_and_nothing_else" {
  command = plan

  assert {
    condition = output.task_commands == {
      "nexgile:operators" = [
        { command = ["bun", "src/admin/cli.ts"], args = true },
        { command = ["bun", "scripts/launch-status.ts"], args = false },
      ]
      "nexgile:launch-status" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }]
    }
    error_message = "Operators start bun run admin's CLI with arguments and the launch status without; the launch-status role only the launch status."
  }
  assert {
    condition     = output.kubernetes_groups == { operator = "nexgile:operators", support = "nexgile:support", launch-status = "nexgile:launch-status", drift = "nexgile:drift" }
    error_message = "Each role has its own Kubernetes group."
  }
  assert {
    condition     = output.operator_role_id != "" && output.support_role_id != "" && output.operator_role_id != output.support_role_id && output.break_glass_alert_id != ""
    error_message = "Each role and the alert exist."
  }
  assert {
    condition     = output.tags["nexgile:env"] == "staging" && output.tags["nexgile:service"] == "access" && output.tags["nexgile:owner"] == "platform"
    error_message = "The module sets nexgile:env and nexgile:service and keeps the given tags."
  }
}

run "support_never_starts_a_task" {
  command = plan

  assert {
    condition     = !contains(keys(output.task_commands), "nexgile:support")
    error_message = "Support has no task command."
  }
}

run "without_principals_there_is_no_role_and_no_command" {
  command = plan
  variables {
    operator_principals = []
    support_principals  = []
  }

  assert {
    condition     = output.operator_role_id == "" && output.support_role_id == "" && output.task_commands == { "nexgile:launch-status" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }] }
    error_message = "Nobody named: no operator or support role, and only the launch-status role starts its task."
  }
  assert {
    condition     = output.break_glass_alert_id != ""
    error_message = "The break-glass alert exists whoever else has a role."
  }
}

run "a_wildcard_principal_is_refused" {
  command = plan
  variables {
    operator_principals = ["*"]
  }
  expect_failures = [var.operator_principals]
}

run "a_principal_named_twice_is_refused" {
  command = plan
  variables {
    support_principals = ["arn:aws:iam::111111111111:role/a", "arn:aws:iam::111111111111:role/a"]
  }
  expect_failures = [var.support_principals]
}

run "the_alert_needs_an_email_address" {
  command = plan
  variables {
    alert_recipients = ["#on-call"]
  }
  expect_failures = [var.alert_recipients]
}

run "nobody_to_alert_is_refused" {
  command = plan
  variables {
    alert_recipients = []
  }
  expect_failures = [var.alert_recipients]
}

run "a_database_name_too_long_for_its_restores_is_refused" {
  command = plan
  variables {
    database_id = "nexgile-staging-postgres-with-a-name-far-too-long"
  }
  expect_failures = [var.database_id]
}

run "only_staging_or_production" {
  command = plan
  variables {
    env = "ops"
  }
  expect_failures = [var.env]
}

run "the_break_glass_role_is_a_role_name" {
  command = plan
  variables {
    break_glass_role_name = "role/nexgile-break-glass"
  }
  expect_failures = [var.break_glass_role_name]
}

run "the_launch_status_role_is_required" {
  command = plan
  variables {
    launch_status_role_id = " "
  }
  expect_failures = [var.launch_status_role_id]
}

run "the_drift_role_is_required" {
  command = plan
  variables {
    drift_role_id = " "
  }
  expect_failures = [var.drift_role_id]
}
