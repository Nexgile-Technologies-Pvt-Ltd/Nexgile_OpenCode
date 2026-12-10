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

run "the_deploy_job_s_address_and_the_private_subnets_are_accepted" {
  command = plan
  variables {
    allowed_cidrs = ["203.0.113.7/32", "198.51.100.0/24"]
    subnet_ids    = ["subnet-a", "subnet-b"]
  }
}

run "an_open_range_is_refused" {
  command = plan
  variables {
    allowed_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.allowed_cidrs]
}

run "a_range_wider_than_a_24_is_refused" {
  command = plan
  variables {
    allowed_cidrs = ["203.0.0.0/16"]
  }
  expect_failures = [var.allowed_cidrs]
}

run "a_private_address_is_refused" {
  command = plan
  variables {
    allowed_cidrs = ["10.20.0.5/32"]
  }
  expect_failures = [var.allowed_cidrs]
}

run "a_shared_or_link_local_address_is_refused" {
  command = plan
  variables {
    allowed_cidrs = ["203.0.113.7/32", "100.64.1.1/32", "169.254.169.254/32"]
  }
  expect_failures = [var.allowed_cidrs]
}

run "an_ipv6_range_is_refused" {
  command = plan
  variables {
    allowed_cidrs = ["2001:db8::/64"]
  }
  expect_failures = [var.allowed_cidrs]
}

run "a_bare_address_is_refused" {
  command = plan
  variables {
    allowed_cidrs = ["203.0.113.7"]
  }
  expect_failures = [var.allowed_cidrs]
}

run "a_subnet_given_twice_is_refused" {
  command = plan
  variables {
    subnet_ids = ["subnet-a", "subnet-a"]
  }
  expect_failures = [var.subnet_ids]
}

run "a_wildcard_subnet_is_refused" {
  command = plan
  variables {
    subnet_ids = ["*"]
  }
  expect_failures = [var.subnet_ids]
}

run "a_replica_region_names_a_replica_per_key" {
  command = plan
  variables {
    replica_region = "us-west-2"
  }

  assert {
    condition     = toset(keys(output.replica_key_ids)) == toset(["backups", "data", "workspace-secrets"])
    error_message = "A replica_region gives every key a replica."
  }
}

run "no_replica_by_default" {
  command = plan

  assert {
    condition     = length(output.replica_key_ids) == 0
    error_message = "Without a replica_region there is no replica."
  }
}

run "a_replica_region_that_is_not_a_region_is_refused" {
  command = plan
  variables {
    replica_region = "US West"
  }
  expect_failures = [var.replica_region]
}
