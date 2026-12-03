# Contract tests of the postgres module (OPS-02 M1): no cloud account needed.

variables {
  env           = "staging"
  instance_size = "2-vcpu-8-gb"
  storage_gb    = 50
  kms_key_id    = "stub-key-staging-data"
  subnet_ids    = ["stub-staging-private-a", "stub-staging-private-b"]
  allowed_from  = ["identity:platform-api"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "staging_defaults_postgres_16_with_pitr_and_no_public_address" {
  command = plan

  assert {
    condition     = output.port == 5432 && output.endpoint != "" && output.admin_secret_ref != "" && output.ca_bundle != ""
    error_message = "Every output of the contract must be present."
  }
  assert {
    condition     = output.publicly_accessible == false
    error_message = "The database never has a public address."
  }
  assert {
    condition     = output.identifier == "nexgile-staging-postgres" && output.tags["nexgile:service"] == "database"
    error_message = "Name and tags follow nexgile-<env>-postgres."
  }
}

run "production_with_ha_and_autoscaling" {
  command = plan
  variables {
    env            = "production"
    ha             = true
    storage_gb     = 100
    max_storage_gb = 500
  }

  assert {
    condition     = output.identifier == "nexgile-production-postgres"
    error_message = "Production database name."
  }
}

run "production_without_ha_is_refused" {
  command = plan
  variables {
    env = "production"
  }
  expect_failures = [var.ha]
}

run "production_without_deletion_protection_is_refused" {
  command = plan
  variables {
    env                 = "production"
    ha                  = true
    deletion_protection = false
  }
  expect_failures = [var.deletion_protection]
}

run "staging_may_turn_deletion_protection_off" {
  command = plan
  variables {
    deletion_protection = false
  }
}

run "other_engine_versions_are_refused" {
  command = plan
  variables {
    engine_version = "15"
  }
  expect_failures = [var.engine_version]
}

run "pitr_cannot_be_turned_off" {
  command = plan
  variables {
    pitr_enabled = false
  }
  expect_failures = [var.pitr_enabled]
}

run "open_to_the_internet_is_refused" {
  command = plan
  variables {
    allowed_from = ["0.0.0.0/0"]
  }
  expect_failures = [var.allowed_from]
}

run "wildcard_identity_is_refused" {
  command = plan
  variables {
    allowed_from = ["identity:platform-api", "*"]
  }
  expect_failures = [var.allowed_from]
}

run "one_subnet_is_refused" {
  command = plan
  variables {
    subnet_ids = ["stub-staging-private-a"]
  }
  expect_failures = [var.subnet_ids]
}

run "autoscaling_below_storage_is_refused" {
  command = plan
  variables {
    max_storage_gb = 10
  }
  expect_failures = [var.max_storage_gb]
}

run "tiny_storage_is_refused" {
  command = plan
  variables {
    storage_gb = 5
  }
  expect_failures = [var.storage_gb]
}

run "ops_env_is_refused" {
  command = plan
  variables {
    env = "ops"
  }
  expect_failures = [var.env]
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
