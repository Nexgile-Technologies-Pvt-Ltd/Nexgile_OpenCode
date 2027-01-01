# AWS implementation of the object-storage module (OPS-02 M2): S3 buckets with
# public access blocked, ACLs off, SSE-KMS with the given key, versioning,
# lifecycle and CORS as the contract's bucket_settings say, and a policy that
# refuses any request without TLS. web-static and web-frames are served only
# through the CDN: CloudFront distributions of this account may read them
# (cdn-static-site/aws's origin access control). A bucket that holds objects is
# never force-deleted (force_destroy), except in an OPS-17 conformance run.
# platform-api reads and writes objects and exports through an EKS Pod Identity
# role.

data "aws_region" "current" {}
data "aws_partition" "current" {}
data "aws_caller_identity" "current" {}

locals {
  versioned  = { for k, b in var.buckets : k => b if b.versioning }
  with_cors  = { for k, b in var.buckets : k => b if length(b.cors) > 0 }
  app_access = { for k, b in var.buckets : k => b if contains(["objects", "exports"], k) }
}

resource "aws_s3_bucket" "this" {
  for_each      = var.buckets
  bucket        = local.bucket_names[each.key]
  force_destroy = local.conformance
  tags          = merge(local.tags, { Name = local.bucket_names[each.key], "nexgile:bucket" = each.key })
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each                = var.buckets
  bucket                  = aws_s3_bucket.this[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  for_each = var.buckets
  bucket   = aws_s3_bucket.this[each.key].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = var.buckets
  bucket   = aws_s3_bucket.this[each.key].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = each.value.kms_key_id
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_versioning" "this" {
  for_each = local.versioned
  bucket   = aws_s3_bucket.this[each.key].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "this" {
  for_each = var.buckets
  bucket   = aws_s3_bucket.this[each.key].id

  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = each.value.lifecycle.abort_incomplete_multipart_days
    }
  }

  dynamic "rule" {
    for_each = each.value.lifecycle.expire_days == null ? [] : [each.value.lifecycle.expire_days]
    content {
      id     = "expire-objects"
      status = "Enabled"
      filter {}
      expiration {
        days = rule.value
      }
    }
  }

  dynamic "rule" {
    for_each = each.value.lifecycle.noncurrent_expire_days == null ? [] : [each.value.lifecycle.noncurrent_expire_days]
    content {
      id     = "expire-old-versions"
      status = "Enabled"
      filter {}
      noncurrent_version_expiration {
        noncurrent_days = rule.value
      }
    }
  }

  depends_on = [aws_s3_bucket_versioning.this]
}

resource "aws_s3_bucket_cors_configuration" "this" {
  for_each = local.with_cors
  bucket   = aws_s3_bucket.this[each.key].id
  dynamic "cors_rule" {
    for_each = each.value.cors
    content {
      allowed_methods = cors_rule.value.allowed_methods
      allowed_origins = cors_rule.value.allowed_origins
      allowed_headers = cors_rule.value.allowed_headers
      expose_headers  = cors_rule.value.expose_headers
      max_age_seconds = cors_rule.value.max_age_seconds
    }
  }
}

data "aws_iam_policy_document" "bucket" {
  for_each = var.buckets
  statement {
    sid       = "DenyWithoutTls"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.this[each.key].arn, "${aws_s3_bucket.this[each.key].arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }

  # The CDN reads the web buckets through its origin access control. Only this
  # account's distributions may; ListBucket makes a missing file a 404, not a 403.
  dynamic "statement" {
    for_each = contains(["web-static", "web-frames"], each.key) ? [each.key] : []
    content {
      sid       = "CloudFrontReads"
      effect    = "Allow"
      actions   = ["s3:GetObject", "s3:ListBucket"]
      resources = [aws_s3_bucket.this[each.key].arn, "${aws_s3_bucket.this[each.key].arn}/*"]
      principals {
        type        = "Service"
        identifiers = ["cloudfront.amazonaws.com"]
      }
      condition {
        test     = "StringEquals"
        variable = "AWS:SourceAccount"
        values   = [data.aws_caller_identity.current.account_id]
      }
      condition {
        test     = "ArnLike"
        variable = "AWS:SourceArn"
        values   = ["arn:${data.aws_partition.current.partition}:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/*"]
      }
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  for_each   = var.buckets
  bucket     = aws_s3_bucket.this[each.key].id
  policy     = data.aws_iam_policy_document.bucket[each.key].json
  depends_on = [aws_s3_bucket_public_access_block.this]
}

# platform-api's identity (EKS Pod Identity): read and write objects and exports.
data "aws_iam_policy_document" "pod_identity_trust" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "platform_api" {
  count              = length(local.app_access) > 0 ? 1 : 0
  name               = "nexgile-${var.env}-platform-api-storage"
  assume_role_policy = data.aws_iam_policy_document.pod_identity_trust.json
  tags               = local.tags
}

data "aws_iam_policy_document" "platform_api" {
  count = length(local.app_access) > 0 ? 1 : 0
  statement {
    sid       = "ListTheBuckets"
    actions   = ["s3:ListBucket", "s3:GetBucketLocation"]
    resources = [for k, b in local.app_access : aws_s3_bucket.this[k].arn]
  }
  # `storage.ts check` (PLT-17, after each deploy) reads these settings back
  # with the service's own credentials; it may read them, never change them.
  statement {
    sid       = "ReadTheBucketSettings"
    actions   = ["s3:GetBucketVersioning", "s3:GetBucketPublicAccessBlock", "s3:GetEncryptionConfiguration", "s3:GetLifecycleConfiguration", "s3:GetBucketCORS"]
    resources = [for k, b in local.app_access : aws_s3_bucket.this[k].arn]
  }
  statement {
    sid       = "ReadWriteObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts", "s3:GetObjectVersion"]
    resources = [for k, b in local.app_access : "${aws_s3_bucket.this[k].arn}/*"]
  }
  statement {
    sid       = "UseTheBucketKeys"
    actions   = ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey", "kms:ReEncrypt*", "kms:DescribeKey"]
    resources = distinct([for k, b in local.app_access : b.kms_key_id])
  }
  # OPS-06: `storage.ts check --replication` (after each deploy) reads the
  # copy's settings back: objects' replication rule, and the replica's
  # versioning and lifecycle. Settings only, never an object of the replica.
  dynamic "statement" {
    for_each = local.replicate ? [1] : []
    content {
      sid       = "ReadTheReplicationRule"
      actions   = ["s3:GetReplicationConfiguration"]
      resources = [aws_s3_bucket.this["objects"].arn]
    }
  }
  dynamic "statement" {
    for_each = local.replicate ? [1] : []
    content {
      sid       = "ReadTheReplicaSettings"
      actions   = ["s3:GetBucketVersioning", "s3:GetLifecycleConfiguration"]
      resources = [aws_s3_bucket.replica[0].arn]
    }
  }
  # OPS-06: PLT-17's deletion hooks repeat every deletion in the replica, every
  # version; nothing else (no read, no write).
  dynamic "statement" {
    for_each = local.replicate ? [1] : []
    content {
      sid       = "DeleteInTheReplica"
      actions   = ["s3:ListBucket", "s3:ListBucketVersions"]
      resources = [aws_s3_bucket.replica[0].arn]
    }
  }
  dynamic "statement" {
    for_each = local.replicate ? [1] : []
    content {
      sid       = "DeleteReplicaVersions"
      actions   = ["s3:DeleteObject", "s3:DeleteObjectVersion"]
      resources = ["${aws_s3_bucket.replica[0].arn}/*"]
    }
  }
}

resource "aws_iam_role_policy" "platform_api" {
  count  = length(local.app_access) > 0 ? 1 : 0
  name   = "objects-and-exports"
  role   = aws_iam_role.platform_api[0].id
  policy = data.aws_iam_policy_document.platform_api[0].json
}

# OPS-06 step 5: objects replicates to a bucket in replica_region, versioned,
# with non-current versions kept as long as in the source, encrypted with a key
# of its own there (a key never leaves its region). Delete markers replicate;
# a delete of one version does not (S3 documents it), so platform-api repeats
# every deletion in the replica (the replica output; delete rights only).
locals {
  replicate = var.replica_region != null && contains(keys(var.buckets), "objects")
}

resource "aws_kms_key" "replica" {
  count                   = local.replicate ? 1 : 0
  region                  = var.replica_region
  description             = "nexgile ${var.env}: the objects replica in ${coalesce(var.replica_region, "-")} (OPS-06)"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = merge(local.tags, { Name = local.replica_name })

  lifecycle {
    precondition {
      condition     = var.replica_region != data.aws_region.current.region
      error_message = "replica_region must be another region than the buckets': a copy in the same region does not survive losing it."
    }
  }
}

resource "aws_kms_alias" "replica" {
  count         = local.replicate ? 1 : 0
  region        = var.replica_region
  name          = "alias/${local.replica_name}"
  target_key_id = aws_kms_key.replica[0].key_id
}

resource "aws_s3_bucket" "replica" {
  count         = local.replicate ? 1 : 0
  region        = var.replica_region
  bucket        = local.replica_name
  force_destroy = local.conformance
  tags          = merge(local.tags, { Name = local.replica_name, "nexgile:bucket" = "objects-replica" })
}

resource "aws_s3_bucket_public_access_block" "replica" {
  count                   = local.replicate ? 1 : 0
  region                  = var.replica_region
  bucket                  = aws_s3_bucket.replica[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "replica" {
  count  = local.replicate ? 1 : 0
  region = var.replica_region
  bucket = aws_s3_bucket.replica[0].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "replica" {
  count  = local.replicate ? 1 : 0
  region = var.replica_region
  bucket = aws_s3_bucket.replica[0].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.replica[0].arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_versioning" "replica" {
  count  = local.replicate ? 1 : 0
  region = var.replica_region
  bucket = aws_s3_bucket.replica[0].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "replica" {
  count  = local.replicate ? 1 : 0
  region = var.replica_region
  bucket = aws_s3_bucket.replica[0].id

  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = try(var.buckets["objects"].lifecycle.noncurrent_expire_days, 35)
    }
  }

  depends_on = [aws_s3_bucket_versioning.replica]
}

data "aws_iam_policy_document" "replica_bucket" {
  count = local.replicate ? 1 : 0
  statement {
    sid       = "DenyWithoutTls"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.replica[0].arn, "${aws_s3_bucket.replica[0].arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "replica" {
  count      = local.replicate ? 1 : 0
  region     = var.replica_region
  bucket     = aws_s3_bucket.replica[0].id
  policy     = data.aws_iam_policy_document.replica_bucket[0].json
  depends_on = [aws_s3_bucket_public_access_block.replica]
}

data "aws_iam_policy_document" "replication_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["s3.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "replication" {
  count              = local.replicate ? 1 : 0
  name               = "nexgile-${var.env}-objects-replication"
  assume_role_policy = data.aws_iam_policy_document.replication_trust.json
  tags               = local.tags
}

data "aws_iam_policy_document" "replication" {
  count = local.replicate ? 1 : 0
  statement {
    sid       = "ReadTheSource"
    actions   = ["s3:GetReplicationConfiguration", "s3:ListBucket"]
    resources = [aws_s3_bucket.this["objects"].arn]
  }
  statement {
    sid       = "ReadTheSourceVersions"
    actions   = ["s3:GetObjectVersionForReplication", "s3:GetObjectVersionAcl", "s3:GetObjectVersionTagging"]
    resources = ["${aws_s3_bucket.this["objects"].arn}/*"]
  }
  statement {
    sid       = "WriteTheReplica"
    actions   = ["s3:ReplicateObject", "s3:ReplicateDelete", "s3:ReplicateTags"]
    resources = ["${aws_s3_bucket.replica[0].arn}/*"]
  }
  statement {
    sid       = "DecryptTheSource"
    actions   = ["kms:Decrypt"]
    resources = [var.buckets["objects"].kms_key_id]
  }
  statement {
    sid       = "EncryptTheReplica"
    actions   = ["kms:Encrypt", "kms:GenerateDataKey"]
    resources = [aws_kms_key.replica[0].arn]
  }
}

resource "aws_iam_role_policy" "replication" {
  count  = local.replicate ? 1 : 0
  name   = "objects-to-${coalesce(var.replica_region, "-")}"
  role   = aws_iam_role.replication[0].id
  policy = data.aws_iam_policy_document.replication[0].json
}

resource "aws_s3_bucket_replication_configuration" "objects" {
  count  = local.replicate ? 1 : 0
  bucket = aws_s3_bucket.this["objects"].id
  role   = aws_iam_role.replication[0].arn

  rule {
    id     = "objects-to-backup-region"
    status = "Enabled"
    filter {}

    delete_marker_replication {
      status = "Enabled"
    }

    source_selection_criteria {
      sse_kms_encrypted_objects {
        status = "Enabled"
      }
    }

    destination {
      bucket        = aws_s3_bucket.replica[0].arn
      storage_class = "STANDARD"
      encryption_configuration {
        replica_kms_key_id = aws_kms_key.replica[0].arn
      }
    }
  }

  depends_on = [aws_s3_bucket_versioning.this, aws_s3_bucket_versioning.replica]
}

locals {
  outputs = {
    # The SDK's default endpoint for the region; signed URLs use the regional host.
    endpoint        = ""
    public_endpoint = "https://s3.${data.aws_region.current.region}.amazonaws.com"
    # Empty where no bucket is platform-api's (the ops environment's state buckets).
    platform_api_identity  = length(local.app_access) > 0 ? aws_iam_role.platform_api[0].arn : ""
    platform_api_principal = length(local.app_access) > 0 ? aws_iam_role.platform_api[0].arn : ""
    # The s3 driver signs for OBJECT_STORAGE_REGION (default us-east-1).
    driver_settings = { OBJECT_STORAGE_REGION = data.aws_region.current.region }
    # CloudFront reads the bucket at its regional host, signed by the origin
    # access control (cdn-static-site/aws).
    cdn_origins = { for k, b in aws_s3_bucket.this : k => { host = b.bucket_regional_domain_name, private_link_target_id = "" } if contains(["web-static", "web-frames"], k) }
    replica     = local.replicate ? { bucket = local.replica_name, endpoint = "https://s3.${var.replica_region}.amazonaws.com", region = var.replica_region } : null
  }
}
