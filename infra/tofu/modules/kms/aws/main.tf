# AWS implementation of the kms module (OPS-02 M2): one customer-managed key per
# purpose, rotated every year, with a readable alias. The backups key is
# multi-Region, so OPS-06 can copy encrypted backups to the backup region with
# a replica of the same key. With a replica_region (OPS-06) every key is
# multi-Region and has its replica there: what the environment encrypted stays
# readable when its region is lost, PLT-09's wrapped organisation keys included.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

# Each key's policy is AWS's default one (the account's IAM policies decide who
# uses the key), plus, on the data key, CloudFront's decrypt for the web buckets
# it serves (cdn-static-site/aws), limited to this account's distributions.
data "aws_iam_policy_document" "key" {
  for_each = toset(var.purposes)

  statement {
    sid       = "AccountIam"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }

  dynamic "statement" {
    for_each = each.key == "data" ? [each.key] : []
    content {
      sid       = "CloudFrontReadsWebBuckets"
      actions   = ["kms:Decrypt"]
      resources = ["*"]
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

resource "aws_kms_key" "this" {
  for_each                = toset(var.purposes)
  description             = "nexgile ${var.env}: ${each.key}"
  enable_key_rotation     = var.rotation_enabled
  rotation_period_in_days = 365
  deletion_window_in_days = var.deletion_window_days
  # A key cannot become multi-Region later, so an environment without a
  # replica_region keeps single-Region keys (the conformance runs).
  multi_region = each.key == "backups" || var.replica_region != null
  policy       = data.aws_iam_policy_document.key[each.key].json
  tags         = merge(local.tags, { Name = local.key_aliases[each.key], "nexgile:purpose" = each.key })
}

resource "aws_kms_alias" "this" {
  for_each      = toset(var.purposes)
  name          = "alias/${local.key_aliases[each.key]}"
  target_key_id = aws_kms_key.this[each.key].key_id
}

# The replicas: the same key material and rotation, the same policy and
# alias, administered in the replica region.
resource "aws_kms_replica_key" "this" {
  for_each                = var.replica_region == null ? toset([]) : toset(var.purposes)
  region                  = var.replica_region
  description             = "nexgile ${var.env}: ${each.key} (replica)"
  primary_key_arn         = aws_kms_key.this[each.key].arn
  deletion_window_in_days = var.deletion_window_days
  policy                  = data.aws_iam_policy_document.key[each.key].json
  tags                    = merge(local.tags, { Name = local.key_aliases[each.key], "nexgile:purpose" = each.key })

  lifecycle {
    precondition {
      condition     = var.replica_region != data.aws_region.current.region
      error_message = "replica_region must be another region than the environment's: a copy in the same region does not survive losing it."
    }
  }
}

resource "aws_kms_alias" "replica" {
  for_each      = aws_kms_replica_key.this
  region        = var.replica_region
  name          = "alias/${local.key_aliases[each.key]}"
  target_key_id = each.value.key_id
}

locals {
  outputs = {
    # ARNs: every AWS service that encrypts with a key accepts its ARN.
    key_ids         = { for p in var.purposes : p => aws_kms_key.this[p].arn }
    replica_key_ids = { for p, k in aws_kms_replica_key.this : p => k.arn }
  }
}
