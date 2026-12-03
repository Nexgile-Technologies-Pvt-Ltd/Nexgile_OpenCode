# Contract tests of the registry module (OPS-02 M1): no cloud account needed.

variables {
  env        = "staging"
  kms_key_id = "stub-key-staging-data"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "platform_api_and_cloud_runner_by_default" {
  command = plan

  assert {
    condition     = keys(output.repository_urls) == ["cloud-runner", "platform-api"]
    error_message = "Expected the platform-api and cloud-runner repositories."
  }
}

run "mutable_tags_are_refused" {
  command = plan
  variables {
    immutable_tags = false
  }
  expect_failures = [var.immutable_tags]
}

run "scan_on_push_cannot_be_turned_off" {
  command = plan
  variables {
    scan_on_push = false
  }
  expect_failures = [var.scan_on_push]
}

run "missing_key_is_refused" {
  command = plan
  variables {
    kms_key_id = " "
  }
  expect_failures = [var.kms_key_id]
}

run "upper_case_repository_is_refused" {
  command = plan
  variables {
    repositories = ["Platform-API"]
  }
  expect_failures = [var.repositories]
}

run "duplicate_repository_is_refused" {
  command = plan
  variables {
    repositories = ["platform-api", "platform-api"]
  }
  expect_failures = [var.repositories]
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
