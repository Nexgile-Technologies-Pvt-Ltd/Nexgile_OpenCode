# Tests of envs/backup (OPS-06 step 4) with terraform.tfvars on a mocked AWS
# provider: no account. Run with `tofu init -backend=false` first. The
# account ids terraform.tfvars leaves null (Aryan's, #580 A) are set here.

mock_provider "aws" {
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:us-west-2:333333333333:key/33333333-3333-3333-3333-333333333333"
      key_id = "33333333-3333-3333-3333-333333333333"
    }
  }
  mock_resource "aws_s3_bucket" {
    defaults = {
      arn = "arn:aws:s3:::nexgile-backup-bucket"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "333333333333"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  account_id = "333333333333"
  environments = {
    staging    = { account_id = "111111111111" }
    production = { account_id = "222222222222" }
  }
}

run "each_environment_has_a_locked_bucket_in_the_backup_region" {
  command = plan

  assert {
    condition     = keys(aws_s3_bucket.backups) == ["production", "staging"] && aws_s3_bucket.backups["staging"].bucket == "nexgile-staging-backups" && aws_s3_bucket.backups["production"].bucket == "nexgile-production-backups"
    error_message = "Each environment's dumps go to nexgile-<env>-backups."
  }
  assert {
    condition     = alltrue([for b in aws_s3_bucket.backups : b.object_lock_enabled && b.force_destroy == false])
    error_message = "Each bucket has Object Lock and is never force-destroyed."
  }
  assert {
    condition     = alltrue([for c in aws_s3_bucket_object_lock_configuration.backups : one(one(c.rule).default_retention).mode == "COMPLIANCE" && one(one(c.rule).default_retention).days == 35])
    error_message = "Every dump is locked in compliance mode for 35 days: nobody deletes it sooner."
  }
  assert {
    condition     = alltrue([for v in aws_s3_bucket_versioning.backups : one(v.versioning_configuration).status == "Enabled"])
    error_message = "Each bucket keeps every version."
  }
  assert {
    condition     = alltrue([for e in aws_s3_bucket_server_side_encryption_configuration.backups : one(one(e.rule).apply_server_side_encryption_by_default).sse_algorithm == "aws:kms" && one(e.rule).bucket_key_enabled])
    error_message = "Dumps are encrypted with the backup account's own key."
  }
  assert {
    condition     = alltrue([for p in aws_s3_bucket_public_access_block.backups : p.block_public_acls && p.block_public_policy && p.ignore_public_acls && p.restrict_public_buckets])
    error_message = "No dump bucket is ever public."
  }
  assert {
    condition     = alltrue([for l in aws_s3_bucket_lifecycle_configuration.backups : anytrue([for r in l.rule : r.id == "expire-dumps" && one(r.expiration).days == 36 && one(r.noncurrent_version_expiration).noncurrent_days == 1 && one(r.abort_incomplete_multipart_upload).days_after_initiation == 1])])
    error_message = "A dump is removed after its lock ends, and an unfinished upload after a day."
  }
  assert {
    condition     = alltrue([for l in aws_s3_bucket_logging.backups : l.target_bucket == aws_s3_bucket.access_logs.id]) && length(aws_s3_bucket_logging.backups) == 2
    error_message = "Every request to a dump bucket is logged."
  }
  assert {
    condition     = aws_s3_bucket_lifecycle_configuration.access_logs.rule[0].expiration[0].days == 400
    error_message = "The access log is kept 400 days."
  }
  assert {
    condition     = aws_kms_key.backups.enable_key_rotation && aws_kms_key.backups.deletion_window_in_days == 30
    error_message = "The key rotates yearly and waits 30 days before a deletion."
  }
}

run "only_the_environments_dump_job_writes_and_it_never_reads" {
  command = plan

  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.backups["staging"].statement :
      s.sid == "DumpJobWrites" && s.effect != "Deny" && s.actions == toset(["s3:PutObject", "s3:AbortMultipartUpload"]) &&
      one(s.principals).identifiers == toset(["arn:aws:iam::111111111111:role/nexgile-staging-backup-dump"]) &&
      s.resources == toset(["arn:aws:s3:::nexgile-staging-backups/dumps/*"])
    ])
    error_message = "Only staging's dump job role, in staging's account, puts objects under dumps/ of staging's bucket."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.backups["production"].statement :
      s.sid == "DumpJobNeverReadsOrDeletes" && s.effect == "Deny" &&
      alltrue([for a in ["s3:GetObject", "s3:ListBucket", "s3:DeleteObject", "s3:DeleteObjectVersion", "s3:BypassGovernanceRetention", "s3:PutObjectRetention"] : contains(s.actions, a)]) &&
      one(s.principals).identifiers == toset(["arn:aws:iam::222222222222:role/nexgile-production-backup-dump"])
    ])
    error_message = "The dump job is denied every read, list and delete, whatever its own account grants."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.backups["staging"].statement :
      s.sid == "DumpJobReadsTheProtection" && s.actions == toset(["s3:GetBucketVersioning", "s3:GetBucketObjectLockConfiguration"]) && s.resources == toset(["arn:aws:s3:::nexgile-staging-backups"])
    ])
    error_message = "The dump job reads the bucket's versioning and lock settings, on the bucket only, never an object."
  }
  assert {
    condition     = alltrue([for e in ["staging", "production"] : anytrue([for s in data.aws_iam_policy_document.backups[e].statement : s.sid == "OnlyTls" && s.effect == "Deny"])])
    error_message = "Every dump bucket refuses a request not over TLS."
  }
  assert {
    condition     = alltrue([for e in ["staging", "production"] : !anytrue([for s in data.aws_iam_policy_document.backups[e].statement : s.sid == "OperatorsRead"])])
    error_message = "Until Aryan names the operators (#580 E), nobody reads."
  }
}

run "the_two_operators_read" {
  command = plan
  variables {
    operator_principals = ["arn:aws:iam::333333333333:role/AWSReservedSSO_BackupRestore_0123456789abcdef"]
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.backups["staging"].statement :
      s.sid == "OperatorsRead" && contains(s.actions, "s3:GetObjectVersion") && !contains(s.actions, "s3:DeleteObject")
    ])
    error_message = "The operators read and list, and never delete."
  }
}

run "refuses_a_third_reader" {
  command = plan
  variables {
    operator_principals = [
      "arn:aws:iam::333333333333:role/a",
      "arn:aws:iam::333333333333:role/b",
      "arn:aws:iam::333333333333:role/c",
    ]
  }
  expect_failures = [var.operator_principals]
}

run "refuses_a_shorter_lock" {
  command = plan
  variables {
    dump_retention_days = 7
  }
  expect_failures = [var.dump_retention_days]
}

run "refuses_a_missing_account" {
  command = plan
  variables {
    environments = {
      staging = { account_id = null }
    }
  }
  expect_failures = [var.environments]
}

run "refuses_another_cloud" {
  command = plan
  variables {
    cloud = "gcp"
  }
  expect_failures = [var.cloud]
}
