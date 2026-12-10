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
