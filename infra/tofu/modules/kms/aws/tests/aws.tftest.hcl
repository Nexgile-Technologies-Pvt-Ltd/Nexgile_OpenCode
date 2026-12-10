# Tests of the AWS kms folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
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
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:us-east-2:111111111111:key/mrk-00000000000000000000000000000000"
      key_id = "mrk-00000000000000000000000000000000"
    }
  }
  mock_resource "aws_kms_replica_key" {
    defaults = {
      arn    = "arn:aws:kms:us-west-2:111111111111:key/mrk-00000000000000000000000000000000"
      key_id = "mrk-00000000000000000000000000000000"
    }
  }
}

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_rotated_key_and_alias_per_purpose" {
  command = plan

  assert {
    condition     = toset(keys(aws_kms_key.this)) == toset(["data", "workspace-secrets", "backups"])
    error_message = "One key per purpose."
  }
  assert {
    condition     = alltrue([for k in aws_kms_key.this : k.enable_key_rotation && k.rotation_period_in_days == 365 && k.deletion_window_in_days == 30])
    error_message = "Every key rotates yearly and waits 30 days before deletion."
  }
  assert {
    condition     = aws_kms_alias.this["workspace-secrets"].name == "alias/nexgile-staging-workspace-secrets"
    error_message = "Aliases are alias/nexgile-<env>-<purpose>."
  }
  assert {
    condition     = aws_kms_key.this["backups"].multi_region && !aws_kms_key.this["data"].multi_region
    error_message = "Without a replica_region only the backups key is multi-Region."
  }
  assert {
    condition     = length(aws_kms_replica_key.this) == 0 && output.replica_key_ids == {}
    error_message = "Without a replica_region there is no replica."
  }
}

run "a_replica_region_copies_every_key_there" {
  command = apply
  variables {
    replica_region = "us-west-2"
  }

  assert {
    condition     = alltrue([for k in aws_kms_key.this : k.multi_region])
    error_message = "With a replica_region every key is multi-Region (a key cannot become one later)."
  }
  assert {
    condition     = toset(keys(aws_kms_replica_key.this)) == toset(["data", "workspace-secrets", "backups"]) && alltrue([for k in aws_kms_replica_key.this : k.region == "us-west-2" && k.deletion_window_in_days == 30])
    error_message = "Each key has its replica in the replica region, waiting as long before deletion."
  }
  assert {
    condition     = aws_kms_replica_key.this["workspace-secrets"].primary_key_arn == aws_kms_key.this["workspace-secrets"].arn
    error_message = "A replica copies its own purpose's key."
  }
  assert {
    condition     = aws_kms_alias.replica["data"].name == "alias/nexgile-staging-data" && aws_kms_alias.replica["data"].region == "us-west-2"
    error_message = "A replica has the same alias, in the replica region."
  }
  assert {
    condition     = keys(output.replica_key_ids) == ["backups", "data", "workspace-secrets"] && startswith(output.replica_key_ids["data"], "arn:aws:kms:us-west-2:")
    error_message = "replica_key_ids are the replicas' ARNs."
  }
}

run "a_replica_in_the_same_region_is_refused" {
  command = plan
  variables {
    replica_region = "us-east-2"
  }
  expect_failures = [aws_kms_replica_key.this]
}

run "a_shorter_deletion_window_is_kept" {
  command = plan
  variables {
    deletion_window_days = 7
  }
  assert {
    condition     = alltrue([for k in aws_kms_key.this : k.deletion_window_in_days == 7])
    error_message = "deletion_window_days reaches every key."
  }
}

run "rotation_cannot_be_turned_off" {
  command = plan
  variables {
    rotation_enabled = false
  }
  expect_failures = [var.rotation_enabled]
}

run "key_ids_are_arns" {
  command = apply
  assert {
    condition     = alltrue([for id in values(output.key_ids) : startswith(id, "arn:aws:kms:")]) && length(output.key_ids) == 3
    error_message = "key_ids are the keys' ARNs."
  }
}

run "the_account_keeps_its_keys_and_cloudfront_decrypts_only_with_the_data_key" {
  command = plan

  assert {
    condition     = alltrue([for p in ["data", "workspace-secrets", "backups"] : one([for s in data.aws_iam_policy_document.key[p].statement : s if s.sid == "AccountIam"]).principals == toset([{ type = "AWS", identifiers = toset(["arn:aws:iam::111111111111:root"]) }])])
    error_message = "Every key keeps AWS's default policy: the account's IAM decides who uses it."
  }
  assert {
    condition     = one([for s in data.aws_iam_policy_document.key["data"].statement : s.actions if s.sid == "CloudFrontReadsWebBuckets"]) == toset(["kms:Decrypt"])
    error_message = "CloudFront may decrypt with the data key, to serve the web buckets."
  }
  assert {
    condition     = toset(flatten([for s in data.aws_iam_policy_document.key["data"].statement : [for c in s.condition : c.values] if s.sid == "CloudFrontReadsWebBuckets"])) == toset(["111111111111", "arn:aws:cloudfront::111111111111:distribution/*"])
    error_message = "Only this account's distributions."
  }
  assert {
    condition     = alltrue([for p in ["workspace-secrets", "backups"] : length(data.aws_iam_policy_document.key[p].statement) == 1])
    error_message = "No other key lets CloudFront in."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
