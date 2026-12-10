# The backup environment (OPS-06 step 4): one bucket per environment,
# nexgile-<env>-backups, for the daily dump of its database
# (infra/dr/dump-job.ts, docs/cloud/backups.md). Each bucket:
#
# - keeps every version under S3 Object Lock in compliance mode for
#   dump_retention_days, so nobody (this account's root included) deletes or
#   overwrites a dump sooner, and lifecycle removes it after that;
# - is encrypted with this account's own key, and refuses any request not
#   over TLS;
# - lets only the environment's dump job role (nexgile-<env>-backup-dump, in
#   the environment's own account) put objects under dumps/, and denies that
#   role every read, list and delete;
# - lets only operator_principals (#580 E) read, and logs every request to
#   the access log bucket.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  partition = data.aws_partition.current.partition
  account   = data.aws_caller_identity.current.account_id
  tags      = merge(var.tags, { "nexgile:env" = "backup", "nexgile:service" = "backups" })

  buckets    = { for env, v in var.environments : env => "nexgile-${env}-backups" }
  log_bucket = "nexgile-backup-access-logs"

  # The dump job's task role in each environment's account (scheduled-job
  # names it nexgile-<env>-<name>).
  writers = { for env, v in var.environments : env => "arn:${local.partition}:iam::${v.account_id}:role/nexgile-${env}-backup-dump" }

  # What a write of the dump job takes: a multipart upload, and its abort
  # when the job fails.
  write_actions = ["s3:PutObject", "s3:AbortMultipartUpload"]
  # What the writer may never do, even if its own account granted it.
  writer_denied = [
    "s3:GetObject", "s3:GetObjectVersion", "s3:GetObjectAttributes", "s3:GetObjectVersionAttributes",
    "s3:ListBucket", "s3:ListBucketVersions", "s3:ListBucketMultipartUploads", "s3:ListMultipartUploadParts",
    "s3:DeleteObject", "s3:DeleteObjectVersion", "s3:PutObjectRetention", "s3:PutObjectLegalHold",
    "s3:BypassGovernanceRetention", "s3:RestoreObject",
  ]
  read_actions = ["s3:GetObject", "s3:GetObjectVersion", "s3:GetObjectAttributes", "s3:GetObjectVersionAttributes"]
  list_actions = ["s3:ListBucket", "s3:ListBucketVersions"]
}

# ── The key ─────────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "key" {
  statement {
    sid       = "AccountAdministers"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:${local.partition}:iam::${local.account}:root"]
    }
  }
  # A multipart upload under SSE-KMS needs GenerateDataKey and Decrypt, and
  # only through S3, for its own environment's bucket.
  dynamic "statement" {
    for_each = local.writers
    content {
      sid       = "${title(statement.key)}DumpJobEncrypts"
      actions   = ["kms:GenerateDataKey", "kms:Decrypt"]
      resources = ["*"]
      principals {
        type        = "AWS"
        identifiers = [statement.value]
      }
      condition {
        test     = "StringEquals"
        variable = "kms:ViaService"
        values   = ["s3.${var.region}.amazonaws.com"]
      }
      condition {
        test     = "StringEquals"
        variable = "kms:EncryptionContext:aws:s3:arn"
        values   = ["arn:${local.partition}:s3:::${local.buckets[statement.key]}"]
      }
    }
  }
  dynamic "statement" {
    for_each = length(var.operator_principals) > 0 ? [1] : []
    content {
      sid       = "OperatorsDecrypt"
      actions   = ["kms:Decrypt"]
      resources = ["*"]
      principals {
        type        = "AWS"
        identifiers = var.operator_principals
      }
      condition {
        test     = "StringEquals"
        variable = "kms:ViaService"
        values   = ["s3.${var.region}.amazonaws.com"]
      }
    }
  }
}

resource "aws_kms_key" "backups" {
  description             = "nexgile backup: the environments' dumps"
  enable_key_rotation     = true
  rotation_period_in_days = 365
  deletion_window_in_days = 30
  policy                  = data.aws_iam_policy_document.key.json
  tags                    = merge(local.tags, { Name = "nexgile-backups" })
}

resource "aws_kms_alias" "backups" {
  name          = "alias/nexgile-backups"
  target_key_id = aws_kms_key.backups.key_id
}

# ── The access log ──────────────────────────────────────────────────────────

# S3 server access logs take SSE-S3 only; the log bucket refuses every write
# but the logging service's from this account's dump buckets.
resource "aws_s3_bucket" "access_logs" {
  bucket        = local.log_bucket
  force_destroy = false
  tags          = merge(local.tags, { Name = local.log_bucket })
}

resource "aws_s3_bucket_public_access_block" "access_logs" {
  bucket                  = aws_s3_bucket.access_logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "access_logs" {
  bucket = aws_s3_bucket.access_logs.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "access_logs" {
  bucket = aws_s3_bucket.access_logs.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "access_logs" {
  bucket = aws_s3_bucket.access_logs.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "access_logs" {
  bucket = aws_s3_bucket.access_logs.id
  rule {
    id     = "expire"
    status = "Enabled"
    filter {}
    expiration {
      days = var.access_log_days
    }
    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }
}

data "aws_iam_policy_document" "access_logs" {
  statement {
    sid       = "S3LogsTheDumpBuckets"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.access_logs.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["logging.s3.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account]
    }
    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = [for b in values(local.buckets) : "arn:${local.partition}:s3:::${b}"]
    }
  }
  statement {
    sid       = "OnlyTls"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.access_logs.arn, "${aws_s3_bucket.access_logs.arn}/*"]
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

resource "aws_s3_bucket_policy" "access_logs" {
  bucket = aws_s3_bucket.access_logs.id
  policy = data.aws_iam_policy_document.access_logs.json
}

# ── The dump buckets ────────────────────────────────────────────────────────

resource "aws_s3_bucket" "backups" {
  for_each            = local.buckets
  bucket              = each.value
  object_lock_enabled = true
  force_destroy       = false
  tags                = merge(local.tags, { Name = each.value, "nexgile:backup-of" = each.key })
}

resource "aws_s3_bucket_public_access_block" "backups" {
  for_each                = local.buckets
  bucket                  = aws_s3_bucket.backups[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "backups" {
  for_each = local.buckets
  bucket   = aws_s3_bucket.backups[each.key].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_versioning" "backups" {
  for_each = local.buckets
  bucket   = aws_s3_bucket.backups[each.key].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_object_lock_configuration" "backups" {
  for_each = local.buckets
  bucket   = aws_s3_bucket.backups[each.key].id
  rule {
    default_retention {
      mode = "COMPLIANCE"
      days = var.dump_retention_days
    }
  }
  depends_on = [aws_s3_bucket_versioning.backups]
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backups" {
  for_each = local.buckets
  bucket   = aws_s3_bucket.backups[each.key].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.backups.arn
    }
    bucket_key_enabled = true
  }
}

# A dump becomes noncurrent one day after its lock ends and is removed a day
# later; S3 never expires a version that is still locked.
resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  for_each = local.buckets
  bucket   = aws_s3_bucket.backups[each.key].id
  rule {
    id     = "expire-dumps"
    status = "Enabled"
    filter {}
    expiration {
      days = var.dump_retention_days + 1
    }
    noncurrent_version_expiration {
      noncurrent_days = 1
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
  rule {
    id     = "remove-expired-delete-markers"
    status = "Enabled"
    filter {}
    expiration {
      expired_object_delete_marker = true
    }
  }
  depends_on = [aws_s3_bucket_versioning.backups]
}

resource "aws_s3_bucket_logging" "backups" {
  for_each      = local.buckets
  bucket        = aws_s3_bucket.backups[each.key].id
  target_bucket = aws_s3_bucket.access_logs.id
  target_prefix = "${aws_s3_bucket.backups[each.key].id}/"
  depends_on    = [aws_s3_bucket_policy.access_logs]
}

data "aws_iam_policy_document" "backups" {
  for_each = local.buckets

  statement {
    sid       = "DumpJobWrites"
    actions   = local.write_actions
    resources = ["arn:${local.partition}:s3:::${each.value}/dumps/*"]
    principals {
      type        = "AWS"
      identifiers = [local.writers[each.key]]
    }
  }
  # The job checks after each dump that the bucket still keeps versions under
  # its lock (backup_bucket_protected): two settings, never an object.
  statement {
    sid       = "DumpJobReadsTheProtection"
    actions   = ["s3:GetBucketVersioning", "s3:GetBucketObjectLockConfiguration"]
    resources = ["arn:${local.partition}:s3:::${each.value}"]
    principals {
      type        = "AWS"
      identifiers = [local.writers[each.key]]
    }
  }
  statement {
    sid       = "DumpJobNeverReadsOrDeletes"
    effect    = "Deny"
    actions   = local.writer_denied
    resources = ["arn:${local.partition}:s3:::${each.value}", "arn:${local.partition}:s3:::${each.value}/*"]
    principals {
      type        = "AWS"
      identifiers = [local.writers[each.key]]
    }
  }
  # Every object is encrypted with this account's key (the default), never a
  # key the writer brings.
  statement {
    sid       = "OnlyThisAccountsKey"
    effect    = "Deny"
    actions   = ["s3:PutObject"]
    resources = ["arn:${local.partition}:s3:::${each.value}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "StringNotEqualsIfExists"
      variable = "s3:x-amz-server-side-encryption-aws-kms-key-id"
      values   = [aws_kms_key.backups.arn]
    }
  }
  dynamic "statement" {
    for_each = length(var.operator_principals) > 0 ? [1] : []
    content {
      sid       = "OperatorsRead"
      actions   = concat(local.read_actions, local.list_actions)
      resources = ["arn:${local.partition}:s3:::${each.value}", "arn:${local.partition}:s3:::${each.value}/*"]
      principals {
        type        = "AWS"
        identifiers = var.operator_principals
      }
    }
  }
  statement {
    sid       = "OnlyTls"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = ["arn:${local.partition}:s3:::${each.value}", "arn:${local.partition}:s3:::${each.value}/*"]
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

resource "aws_s3_bucket_policy" "backups" {
  for_each   = local.buckets
  bucket     = aws_s3_bucket.backups[each.key].id
  policy     = data.aws_iam_policy_document.backups[each.key].json
  depends_on = [aws_s3_bucket_public_access_block.backups]
}
