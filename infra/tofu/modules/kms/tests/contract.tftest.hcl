# Contract tests of the kms module (OPS-02 M1): no cloud account needed.

variables {
  env = "production"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_key_per_purpose_by_default" {
  command = plan

  assert {
    condition     = keys(output.key_ids) == ["backups", "data", "workspace-secrets"]
    error_message = "Expected keys for data, workspace-secrets and backups."
  }
  assert {
    condition     = output.key_aliases["workspace-secrets"] == "nexgile-production-workspace-secrets"
    error_message = "Aliases are nexgile-<env>-<purpose>."
  }
  assert {
    condition     = output.tags["nexgile:service"] == "kms" && output.tags["nexgile:env"] == "production"
    error_message = "Tags must name the environment and the service."
  }
}

run "extra_purpose_is_allowed" {
  command = plan
  variables {
    purposes = ["data", "workspace-secrets", "backups", "registry"]
  }

  assert {
    condition     = length(output.key_ids) == 4
    error_message = "An extra purpose adds a key."
  }
}

run "missing_backups_key_is_refused" {
  command = plan
  variables {
    purposes = ["data", "workspace-secrets"]
  }
  expect_failures = [var.purposes]
}

run "duplicate_purpose_is_refused" {
  command = plan
  variables {
    purposes = ["data", "data", "workspace-secrets", "backups"]
  }
  expect_failures = [var.purposes]
}

run "rotation_cannot_be_turned_off" {
  command = plan
  variables {
    rotation_enabled = false
  }
  expect_failures = [var.rotation_enabled]
}

run "short_deletion_window_is_refused" {
  command = plan
  variables {
    deletion_window_days = 3
  }
  expect_failures = [var.deletion_window_days]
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
