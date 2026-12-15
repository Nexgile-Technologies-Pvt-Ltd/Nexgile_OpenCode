# Tests of envs/ops (OPS-02 M2) with terraform.tfvars on a mocked AWS provider:
# no account. Run with `tofu init -backend=false` first.

mock_provider "aws" {
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:us-east-2:111111111111:key/00000000-0000-0000-0000-000000000000"
      key_id = "00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "aws_s3_bucket" {
    defaults = {
      arn = "arn:aws:s3:::nexgile-ops-bucket"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-ops"
    }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com"
    }
  }
  mock_resource "aws_cloudtrail" {
    defaults = {
      arn = "arn:aws:cloudtrail:us-east-2:111111111111:trail/nexgile-organization"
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

run "state_lives_in_one_versioned_encrypted_bucket" {
  command = plan

  assert {
    condition     = module.state.bucket_names["tofu-state"] == "nexgile-ops-tofu-state"
    error_message = "The state bucket is nexgile-ops-tofu-state, as backend.tf names it."
  }
  assert {
    condition     = module.state.bucket_settings["tofu-state"].versioning && module.state.bucket_settings["tofu-state"].noncurrent_expire_days == 365
    error_message = "State is versioned and old versions are kept a year."
  }
  assert {
    condition     = module.state.platform_api_identity == ""
    error_message = "The ops environment makes no platform-api role."
  }
}

run "the_organisation_trail_records_every_region_and_validates_its_files" {
  command = plan
  variables {
    organization_trail = true
  }

  assert {
    condition     = aws_cloudtrail.organization.is_multi_region_trail && aws_cloudtrail.organization.is_organization_trail && aws_cloudtrail.organization.enable_log_file_validation && aws_cloudtrail.organization.include_global_service_events
    error_message = "One organisation trail: every region, global services, log file validation."
  }
  assert {
    condition     = aws_s3_bucket.audit.bucket == "nexgile-ops-audit-logs" && !aws_s3_bucket.audit.force_destroy
    error_message = "The audit bucket is never force-deleted."
  }
  assert {
    condition     = aws_s3_bucket_public_access_block.audit.block_public_policy && aws_s3_bucket_public_access_block.audit.restrict_public_buckets
    error_message = "The audit bucket is never public."
  }
  assert {
    condition     = one([for r in aws_s3_bucket_lifecycle_configuration.audit.rule : r.expiration[0].days]) == 400
    error_message = "Audit logs are kept 400 days."
  }
  assert {
    condition     = aws_kms_key.audit.enable_key_rotation
    error_message = "The audit key rotates."
  }
}

run "the_audit_log_is_kept_at_least_400_days" {
  command = plan
  variables {
    audit_log_days = 90
  }
  expect_failures = [var.audit_log_days]
}

run "outputs_after_apply" {
  command = apply
  assert {
    condition     = output.state_bucket == "nexgile-ops-tofu-state" && output.audit_bucket != "" && startswith(output.audit_trail, "arn:aws:cloudtrail:")
    error_message = "The environment names its state bucket, audit bucket and trail."
  }
}

# OPS-03: the nightly drift check reads each environment's state with a role of its own.
run "each_drift_environment_reads_only_its_own_state" {
  command = plan
  variables {
    drift_environments = ["staging", "production"]
  }

  assert {
    condition     = toset(keys(aws_iam_role.state_reader)) == toset(["staging", "production"]) && aws_iam_role.state_reader["production"].name == "nexgile-ops-production-state-reader"
    error_message = "One state-reader role for staging and one for production."
  }
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.state_reader_trust["production"].statement[0].condition : c.variable == "token.actions.githubusercontent.com:sub" && length(c.values) == 1 && contains(c.values, "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production-drift")])
    error_message = "Production's state reader trusts only the production-drift environment."
  }
  assert {
    condition = alltrue([for s in data.aws_iam_policy_document.state_reader["staging"].statement : (
      s.sid == "ReadTheEnvironmentsState" ? length(s.actions) == 1 && contains(s.actions, "s3:GetObject") && length(s.resources) == 1 && contains(s.resources, "arn:aws:s3:::nexgile-ops-tofu-state/staging/terraform.tfstate") :
      s.sid == "ListTheStateBucket" ? length(s.actions) == 1 && contains(s.actions, "s3:ListBucket") :
      s.sid == "DecryptThroughS3" ? length(s.actions) == 1 && contains(s.actions, "kms:Decrypt") && anytrue([for c in s.condition : c.variable == "kms:ViaService" && contains(c.values, "s3.us-east-2.amazonaws.com")]) :
      false
    )])
    error_message = "Staging's state reader may read staging/terraform.tfstate, list the bucket and decrypt through S3, and nothing else: no write, no other state."
  }
  assert {
    condition     = length(aws_iam_openid_connect_provider.github) == 1 && aws_iam_openid_connect_provider.github[0].url == "https://token.actions.githubusercontent.com"
    error_message = "GitHub's OIDC issuer, for STS."
  }
}

# Staging only until it is tested (Aryan, 2026-12-15): the committed values
# apply ops in the nexgile-staging account, beside staging's own GitHub provider.
run "ops_shares_the_staging_account_without_a_github_provider" {
  command = plan

  assert {
    condition     = length(aws_iam_openid_connect_provider.github) == 0 && length(aws_iam_role.state_reader) == 0
    error_message = "With no drift environment, ops makes no GitHub provider (staging's ci-access makes the account's one) and no state reader."
  }
  assert {
    condition     = !aws_cloudtrail.organization.is_organization_trail && aws_cloudtrail.organization.is_multi_region_trail && aws_cloudtrail.organization.enable_log_file_validation
    error_message = "Without an Organization trail, the trail still records every region of its own account and validates its files."
  }
  assert {
    condition     = module.state.bucket_settings["tofu-state"].versioning && aws_s3_bucket.audit.bucket == "nexgile-ops-audit-logs"
    error_message = "The state bucket and the audit bucket are the same as in an ops account of their own."
  }
}

run "no_drift_environment_but_staging_and_production" {
  command = plan
  variables {
    drift_environments = ["staging", "dr"]
  }
  expect_failures = [var.drift_environments]
}
