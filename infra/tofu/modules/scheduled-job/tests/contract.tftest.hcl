# Contract tests of the scheduled-job module (OPS-06 step 3): no cloud account
# needed. The default variables are OPS-06's daily dump job in production.

variables {
  env      = "production"
  name     = "backup-dump"
  image    = "registry.stub.invalid/nexgile-production/cloud-backup@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  command  = ["bun", "/app/dump-job.js"]
  schedule = "0 2 * * *"
  env_vars = {
    NEXGILE_ENV   = "production"
    BACKUP_BUCKET = "nexgile-production-backups"
  }
  secret_refs = {
    DATABASE_BACKUP_URL = "stub-secret:nexgile/production/DATABASE_BACKUP_URL"
  }
  subnet_ids = ["stub-production-private-a", "stub-production-private-b"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_daily_dump_job" {
  command = plan

  assert {
    condition     = output.job_id == "nexgile-production-backup-dump" && output.log_id == "/nexgile/production/backup-dump"
    error_message = "The job is nexgile-<env>-<name> and logs to /nexgile/<env>/<name>."
  }
  assert {
    condition     = output.identity != "" && output.network_identity != "" && output.job_cluster_id != ""
    error_message = "Every output of the contract must be present."
  }
  assert {
    condition     = output.tags["nexgile:env"] == "production" && output.tags["nexgile:service"] == "scheduled-job" && output.tags["nexgile:job"] == "backup-dump"
    error_message = "The module tags its resources with the environment, the service and the job."
  }
}

run "a_job_started_only_by_hand" {
  command = plan
  variables {
    env      = "staging"
    name     = "dr-drill"
    schedule = null
  }
  assert {
    condition     = output.job_id == "nexgile-staging-dr-drill"
    error_message = "A job without a schedule is still defined."
  }
}

run "the_backup_and_dr_accounts" {
  command = plan
  variables {
    env  = "dr"
    name = "drill-cleanup"
  }
  assert {
    condition     = output.job_id == "nexgile-dr-drill-cleanup"
    error_message = "OPS-06's DR account runs its own jobs."
  }
}

run "refuses_a_tag" {
  command = plan
  variables {
    image = "registry.stub.invalid/nexgile-production/cloud-backup:latest"
  }
  expect_failures = [var.image]
}

run "refuses_another_environment" {
  command = plan
  variables {
    env = "conformance"
  }
  expect_failures = [var.env]
}

run "refuses_a_bad_name" {
  command = plan
  variables {
    name = "Backup_Dump"
  }
  expect_failures = [var.name]
}

run "refuses_a_schedule_that_is_not_cron" {
  command = plan
  variables {
    schedule = "daily"
  }
  expect_failures = [var.schedule]
}

run "refuses_a_secret_as_a_plain_setting" {
  command = plan
  variables {
    env_vars = {
      DATABASE_BACKUP_URL = "postgres://nexgile_backup:secret@db/nexgile"
    }
  }
  expect_failures = [var.env_vars]
}

run "refuses_otlp_headers_as_a_plain_setting" {
  command = plan
  variables {
    env_vars = {
      OTEL_EXPORTER_OTLP_HEADERS = "Authorization=Bearer x"
    }
  }
  expect_failures = [var.env_vars]
}

run "refuses_a_lower_case_secret_name" {
  command = plan
  variables {
    secret_refs = {
      database_backup_url = "stub-secret:x"
    }
  }
  expect_failures = [var.secret_refs]
}

run "refuses_no_subnet" {
  command = plan
  variables {
    subnet_ids = []
  }
  expect_failures = [var.subnet_ids]
}

run "refuses_a_wildcard_action" {
  command = plan
  variables {
    permissions = [{ sid = "All", actions = ["*"], resources = ["*"] }]
  }
  expect_failures = [var.permissions]
}

run "refuses_a_bad_size" {
  command = plan
  variables {
    cpu        = 3
    memory_mb  = 100
    scratch_gb = 10
  }
  expect_failures = [var.cpu, var.memory_mb, var.scratch_gb]
}

run "refuses_a_bad_timeout_or_log_retention" {
  command = plan
  variables {
    timeout_minutes = 2
    log_days        = 7
  }
  expect_failures = [var.timeout_minutes, var.log_days]
}

run "refuses_missing_tags" {
  command = plan
  variables {
    tags = { "nexgile:owner" = "platform" }
  }
  expect_failures = [var.tags]
}
