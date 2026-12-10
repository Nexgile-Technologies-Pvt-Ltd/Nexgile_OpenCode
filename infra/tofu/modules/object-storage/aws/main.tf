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
}

resource "aws_iam_role_policy" "platform_api" {
  count  = length(local.app_access) > 0 ? 1 : 0
  name   = "objects-and-exports"
  role   = aws_iam_role.platform_api[0].id
  policy = data.aws_iam_policy_document.platform_api[0].json
}

locals {
  outputs = {
    # The SDK's default endpoint for the region; signed URLs use the regional host.
    endpoint        = ""
    public_endpoint = "https://s3.${data.aws_region.current.region}.amazonaws.com"
    # Empty where no bucket is platform-api's (the ops environment's state buckets).
    platform_api_identity = length(local.app_access) > 0 ? aws_iam_role.platform_api[0].arn : ""
    # The s3 driver signs for OBJECT_STORAGE_REGION (default us-east-1).
    driver_settings = { OBJECT_STORAGE_REGION = data.aws_region.current.region }
    # CloudFront reads the bucket at its regional host, signed by the origin
    # access control (cdn-static-site/aws).
    cdn_origins = { for k, b in aws_s3_bucket.this : k => { host = b.bucket_regional_domain_name, private_link_target_id = "" } if contains(["web-static", "web-frames"], k) }
  }
}
