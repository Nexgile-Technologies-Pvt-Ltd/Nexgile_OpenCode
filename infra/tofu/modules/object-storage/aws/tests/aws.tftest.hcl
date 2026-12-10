# Tests of the AWS object-storage folder (OPS-02 M2) on a mocked provider: no
# account. The buckets are staging's, as in the contract test.

mock_provider "aws" {
  mock_resource "aws_s3_bucket" {
    defaults = {
      arn = "arn:aws:s3:::nexgile-staging-bucket"
    }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:us-west-2:111111111111:key/replica"
      key_id = "replica"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-platform-api-storage"
    }
  }
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "111111111111"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  env            = "staging"
  replica_region = "us-west-2"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
  buckets = {
    objects = {
      versioning = true
      kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/data"
      lifecycle  = { noncurrent_expire_days = 35 }
      cors       = [{ allowed_methods = ["PUT"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    exports = {
      versioning = false
      kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/data"
      lifecycle  = { expire_days = 8 }
      cors       = [{ allowed_methods = ["PUT", "GET"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    web-static = { versioning = true, kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/data" }
    web-frames = { versioning = true, kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/data" }
    backups    = { versioning = true, kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/backups" }
  }
}

run "every_bucket_is_private_encrypted_and_tls_only" {
  command = plan

  assert {
    condition     = aws_s3_bucket.this["objects"].bucket == "nexgile-staging-objects" && length(aws_s3_bucket.this) == 5
    error_message = "One bucket per key, named <prefix>-<env>-<key>."
  }
  assert {
    condition     = alltrue([for b in aws_s3_bucket_public_access_block.this : b.block_public_acls && b.block_public_policy && b.ignore_public_acls && b.restrict_public_buckets])
    error_message = "Public access is blocked on every bucket."
  }
  assert {
    condition     = alltrue([for c in aws_s3_bucket_ownership_controls.this : c.rule[0].object_ownership == "BucketOwnerEnforced"])
    error_message = "ACLs are off on every bucket."
  }
  assert {
    condition     = alltrue([for k, e in aws_s3_bucket_server_side_encryption_configuration.this : one([for r in e.rule : r.apply_server_side_encryption_by_default[0].kms_master_key_id]) == var.buckets[k].kms_key_id])
    error_message = "Every bucket is encrypted with its own key."
  }
  assert {
    condition     = alltrue([for b in aws_s3_bucket.this : !b.force_destroy])
    error_message = "A bucket that holds objects is never force-deleted."
  }
  assert {
    condition     = length(aws_s3_bucket_policy.this) == 5
    error_message = "Every bucket refuses requests without TLS."
  }
}

run "plt17_versioning_lifecycle_and_cors" {
  command = plan

  assert {
    condition     = contains(keys(aws_s3_bucket_versioning.this), "objects") && !contains(keys(aws_s3_bucket_versioning.this), "exports") && contains(keys(aws_s3_bucket_versioning.this), "backups")
    error_message = "objects and backups are versioned, exports is not."
  }
  assert {
    condition     = one([for r in aws_s3_bucket_lifecycle_configuration.this["exports"].rule : r.expiration[0].days if r.id == "expire-objects"]) == 8
    error_message = "exports expires after 8 days."
  }
  assert {
    condition     = one([for r in aws_s3_bucket_lifecycle_configuration.this["objects"].rule : r.noncurrent_version_expiration[0].noncurrent_days if r.id == "expire-old-versions"]) == 35
    error_message = "Old versions in objects expire after 35 days."
  }
  assert {
    condition     = toset(keys(aws_s3_bucket_cors_configuration.this)) == toset(["objects", "exports"])
    error_message = "Only objects and exports accept browser requests."
  }
  assert {
    condition     = one([for r in aws_s3_bucket_cors_configuration.this["exports"].cors_rule : r.allowed_methods]) == toset(["PUT", "GET"])
    error_message = "exports accepts PUT and GET from the browser."
  }
}

run "platform_api_reaches_objects_and_exports_only" {
  command = apply

  assert {
    condition     = output.platform_api_identity == "arn:aws:iam::111111111111:role/nexgile-staging-platform-api-storage"
    error_message = "platform_api_identity is the role's ARN."
  }
  assert {
    condition     = output.public_endpoint == "https://s3.us-east-2.amazonaws.com" && output.endpoint == ""
    error_message = "Signed URLs use the regional host; the server uses the SDK's default."
  }
  assert {
    condition     = output.driver_settings == { OBJECT_STORAGE_REGION = "us-east-2" }
    error_message = "The s3 driver signs for the buckets' region (its default is us-east-1)."
  }
  assert {
    condition     = length(aws_iam_role_policy.platform_api) == 1
    error_message = "platform-api gets one policy for objects and exports."
  }
  assert {
    condition     = toset(one([for s in data.aws_iam_policy_document.platform_api[0].statement : s.actions if s.sid == "ReadTheBucketSettings"])) == toset(["s3:GetBucketVersioning", "s3:GetBucketPublicAccessBlock", "s3:GetEncryptionConfiguration", "s3:GetLifecycleConfiguration", "s3:GetBucketCORS"])
    error_message = "storage.ts check reads the five settings it checks, and nothing else."
  }
  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.platform_api[0].statement : alltrue([for a in s.actions : !can(regex("^s3:(Put|Delete)Bucket|^s3:PutEncryption|^s3:PutLifecycle", a))])])
    error_message = "platform-api changes no bucket setting."
  }
}

run "no_platform_api_role_without_its_buckets" {
  command = apply
  variables {
    env = "ops"
    buckets = {
      tofu-state = { versioning = true, kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/data", lifecycle = { noncurrent_expire_days = 365 } }
    }
  }
  assert {
    condition     = length(aws_iam_role.platform_api) == 0 && output.platform_api_identity == ""
    error_message = "A bucket set without objects or exports makes no platform-api role."
  }
}

run "only_the_account_s_cdn_reads_the_web_buckets" {
  command = plan

  assert {
    condition     = alltrue([for b in ["web-static", "web-frames"] : one([for s in data.aws_iam_policy_document.bucket[b].statement : s if s.sid == "CloudFrontReads"]).principals == toset([{ type = "Service", identifiers = toset(["cloudfront.amazonaws.com"]) }])])
    error_message = "CloudFront may read web-static and web-frames."
  }
  assert {
    condition     = toset(flatten([for s in data.aws_iam_policy_document.bucket["web-static"].statement : [for c in s.condition : c.values] if s.sid == "CloudFrontReads"])) == toset(["111111111111", "arn:aws:cloudfront::111111111111:distribution/*"])
    error_message = "Only this account's distributions read them."
  }
  assert {
    condition     = alltrue([for b in ["objects", "exports", "backups"] : length([for s in data.aws_iam_policy_document.bucket[b].statement : s if s.sid == "CloudFrontReads"]) == 0])
    error_message = "No other bucket is readable by the CDN."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_conformance_run_deletes_its_buckets_with_their_objects" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = alltrue([for b in aws_s3_bucket.this : b.force_destroy && b.tags["nexgile:env"] == "conformance" && startswith(b.bucket, "nexgile-confab12cd-")])
    error_message = "An OPS-17 conformance run's buckets carry its run in their names and are destroyed with their objects."
  }
}

# OPS-06 step 5 (docs/cloud/backups.md)
run "objects_replicates_to_the_backup_region" {
  command = plan

  assert {
    condition     = aws_s3_bucket.replica[0].region == "us-west-2" && aws_s3_bucket.replica[0].bucket == "nexgile-staging-objects-replica" && !aws_s3_bucket.replica[0].force_destroy
    error_message = "The replica is a bucket in the backup region, never force-deleted."
  }
  assert {
    condition     = one(aws_s3_bucket_versioning.replica[0].versioning_configuration).status == "Enabled" && one([for r in aws_s3_bucket_lifecycle_configuration.replica[0].rule : r if r.id == "expire-old-versions"]).noncurrent_version_expiration[0].noncurrent_days == 35
    error_message = "The replica is versioned and keeps non-current versions 35 days, as the source does."
  }
  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.replica[0].rule).apply_server_side_encryption_by_default).kms_master_key_id == aws_kms_key.replica[0].arn && aws_kms_key.replica[0].region == "us-west-2"
    error_message = "The replica is encrypted with a key in its own region."
  }
  assert {
    condition     = one(aws_s3_bucket_replication_configuration.objects[0].rule).status == "Enabled" && one(one(aws_s3_bucket_replication_configuration.objects[0].rule).delete_marker_replication).status == "Enabled" && one(one(aws_s3_bucket_replication_configuration.objects[0].rule).destination).bucket == aws_s3_bucket.replica[0].arn
    error_message = "Every object of objects, and its delete markers, replicate to the replica."
  }
  assert {
    condition     = length(aws_s3_bucket_replication_configuration.objects) == 1 && aws_s3_bucket_replication_configuration.objects[0].bucket == aws_s3_bucket.this["objects"].id
    error_message = "Only objects replicates; exports and the web buckets do not."
  }
}

run "platform_api_may_only_delete_in_the_replica" {
  command = apply

  assert {
    condition     = toset(one([for s in data.aws_iam_policy_document.platform_api[0].statement : s.actions if s.sid == "DeleteReplicaVersions"])) == toset(["s3:DeleteObject", "s3:DeleteObjectVersion"])
    error_message = "PLT-17's deletion hooks delete every version in the replica, and may do nothing else there."
  }
  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.platform_api[0].statement : !anytrue([for r in s.resources : strcontains(r, "objects-replica")]) if !contains(["DeleteInTheReplica", "DeleteReplicaVersions", "ReadTheReplicaSettings"], s.sid)])
    error_message = "No other statement names the replica."
  }
  assert {
    condition     = toset(one([for s in data.aws_iam_policy_document.platform_api[0].statement : s.actions if s.sid == "ReadTheReplicaSettings"])) == toset(["s3:GetBucketVersioning", "s3:GetLifecycleConfiguration"]) && toset(one([for s in data.aws_iam_policy_document.platform_api[0].statement : s.resources if s.sid == "ReadTheReplicaSettings"])) == toset([aws_s3_bucket.replica[0].arn])
    error_message = "storage.ts check --replication reads the replica's versioning and lifecycle, and no object of it."
  }
  assert {
    condition     = toset(one([for s in data.aws_iam_policy_document.platform_api[0].statement : s.actions if s.sid == "ReadTheReplicationRule"])) == toset(["s3:GetReplicationConfiguration"]) && toset(one([for s in data.aws_iam_policy_document.platform_api[0].statement : s.resources if s.sid == "ReadTheReplicationRule"])) == toset([aws_s3_bucket.this["objects"].arn])
    error_message = "storage.ts check --replication reads objects' replication rule, and nothing else's."
  }
  assert {
    condition     = output.replica == { bucket = "nexgile-staging-objects-replica", endpoint = "https://s3.us-west-2.amazonaws.com", region = "us-west-2" }
    error_message = "The replica output gives platform-api's OBJECT_STORAGE_REPLICA_* values."
  }
}

run "the_replica_region_must_be_another_region" {
  command = plan
  variables {
    replica_region = "us-east-2"
  }
  expect_failures = [aws_kms_key.replica]
}
