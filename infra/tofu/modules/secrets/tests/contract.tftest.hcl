# Contract tests of the secrets module (OPS-02 M1): no cloud account needed.

variables {
  env        = "staging"
  kms_key_id = "stub-key-staging-data"
  names      = ["DATABASE_URL", "DATABASE_SYSTEM_URL", "PLATFORM_MASTER_KEY", "PLATFORM_OPERATOR_TOKEN"]
  readers = {
    DATABASE_URL = ["platform-api"]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_reference_per_name_and_no_values" {
  command = plan

  assert {
    condition     = keys(output.secret_refs) == ["DATABASE_SYSTEM_URL", "DATABASE_URL", "PLATFORM_MASTER_KEY", "PLATFORM_OPERATOR_TOKEN"]
    error_message = "Expected one reference per secret name."
  }
  assert {
    condition     = output.secret_paths["PLATFORM_MASTER_KEY"] == "nexgile/staging/PLATFORM_MASTER_KEY"
    error_message = "Secrets live under nexgile/<env>/<NAME>."
  }
}

run "lower_case_name_is_refused" {
  command = plan
  variables {
    names = ["database_url"]
  }
  expect_failures = [var.names]
}

run "duplicate_name_is_refused" {
  command = plan
  variables {
    names = ["DATABASE_URL", "DATABASE_URL"]
  }
  expect_failures = [var.names]
}

run "empty_list_is_refused" {
  command = plan
  variables {
    names = []
  }
  expect_failures = [var.names]
}

run "wildcard_reader_is_refused" {
  command = plan
  variables {
    readers = { DATABASE_URL = ["*"] }
  }
  expect_failures = [var.readers]
}

run "reader_of_unknown_secret_is_refused" {
  command = plan
  variables {
    readers = { GITHUB_APP_PRIVATE_KEY = ["platform-api"] }
  }
  expect_failures = [var.readers]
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

run "a_replica_names_a_region_and_its_key" {
  command = plan
  variables {
    replica = { region = "us-west-2", kms_key_id = "" }
  }
  expect_failures = [var.replica]
}
