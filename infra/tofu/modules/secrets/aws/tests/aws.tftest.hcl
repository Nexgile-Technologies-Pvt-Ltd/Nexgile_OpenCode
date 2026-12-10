# Tests of the AWS secrets folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_secretsmanager_secret" {
    defaults = {
      arn = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/DATABASE_URL-AbCdEf"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "111111111111"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  env        = "staging"
  names      = ["DATABASE_URL", "PLATFORM_OPERATOR_TOKEN"]
  kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/00000000-0000-0000-0000-000000000000"
  readers = {
    DATABASE_URL = ["arn:aws:iam::111111111111:role/nexgile-staging-api"]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "entries_are_named_encrypted_and_hold_no_value" {
  command = plan

  assert {
    condition     = aws_secretsmanager_secret.this["DATABASE_URL"].name == "nexgile/staging/DATABASE_URL"
    error_message = "Entries live at nexgile/<env>/<NAME>."
  }
  assert {
    condition     = alltrue([for s in aws_secretsmanager_secret.this : s.kms_key_id == var.kms_key_id])
    error_message = "Every entry is encrypted with the data key."
  }
  assert {
    condition     = aws_secretsmanager_secret.this["DATABASE_URL"].recovery_window_in_days == 7
    error_message = "Staging keeps a deleted entry 7 days."
  }
  assert {
    condition     = alltrue([for p in aws_secretsmanager_secret_policy.this : p.block_public_policy])
    error_message = "No entry may get a public policy."
  }
}

run "the_policy_names_the_readers_and_denies_everyone_else" {
  command = plan

  assert {
    condition     = length(data.aws_iam_policy_document.access["DATABASE_URL"].statement) == 2
    error_message = "An entry with readers has an allow and a deny statement."
  }
  assert {
    condition     = length(data.aws_iam_policy_document.access["PLATFORM_OPERATOR_TOKEN"].statement) == 1
    error_message = "An entry without readers only denies."
  }
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.access["PLATFORM_OPERATOR_TOKEN"].statement[0].condition : contains(c.values, "arn:aws:iam::111111111111:role/nexgile-break-glass")])
    error_message = "The break-glass role is never denied."
  }
}

run "production_keeps_a_deleted_entry_30_days" {
  command = plan
  variables {
    env = "production"
  }
  assert {
    condition     = alltrue([for s in aws_secretsmanager_secret.this : s.recovery_window_in_days == 30])
    error_message = "Production keeps a deleted entry 30 days."
  }
}

run "a_wildcard_reader_is_refused" {
  command = plan
  variables {
    readers = { DATABASE_URL = ["*"] }
  }
  expect_failures = [var.readers]
}

run "refs_are_arns_not_values" {
  command = apply
  assert {
    condition     = alltrue([for r in values(output.secret_refs) : startswith(r, "arn:aws:secretsmanager:")])
    error_message = "secret_refs are the entries' ARNs."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_conformance_run_deletes_its_secrets_at_once" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = alltrue([for s in aws_secretsmanager_secret.this : s.recovery_window_in_days == 0 && startswith(s.name, "nexgile/confab12cd/") && s.tags["nexgile:env"] == "conformance"])
    error_message = "An OPS-17 conformance run's secrets are deleted without a recovery window, under the run's own path."
  }
}

run "no_replica_by_default" {
  command = plan

  assert {
    condition     = alltrue([for s in aws_secretsmanager_secret.this : length(s.replica) == 0])
    error_message = "Without a replica no secret is copied."
  }
}

run "a_replica_copies_every_secret_with_the_replica_key" {
  command = plan
  variables {
    replica = { region = "us-west-2", kms_key_id = "arn:aws:kms:us-west-2:111111111111:key/mrk-00000000000000000000000000000000" }
  }

  assert {
    condition = alltrue([for s in aws_secretsmanager_secret.this : length(s.replica) == 1 && alltrue([
      for r in s.replica : r.region == "us-west-2" && r.kms_key_id == "arn:aws:kms:us-west-2:111111111111:key/mrk-00000000000000000000000000000000"
    ])])
    error_message = "Every secret has one replica in the replica region, encrypted with the key given for it."
  }
}

run "a_replica_in_the_same_region_is_refused" {
  command = plan
  variables {
    replica = { region = "us-east-2", kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/mrk-00000000000000000000000000000000" }
  }
  expect_failures = [aws_secretsmanager_secret.this]
}
