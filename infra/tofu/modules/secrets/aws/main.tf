# AWS implementation of the secrets module (OPS-02 M2): one Secrets Manager entry
# per name, encrypted with the data key. No version is ever created here: a
# person sets each value (docs/cloud/infrastructure.md), so no value reaches
# OpenTofu's state. Each entry's resource policy lets its readers read it and
# denies everyone else but the break-glass role.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  break_glass_role = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:role/nexgile-break-glass"
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(var.names)
  name                    = local.secret_paths[each.key]
  description             = "nexgile ${var.env}: ${each.key} (value set by a person, never by OpenTofu)"
  kms_key_id              = var.kms_key_id
  recovery_window_in_days = var.env == "production" ? 30 : local.conformance ? 0 : 7
  tags                    = merge(local.tags, { Name = local.secret_paths[each.key] })
}

data "aws_iam_policy_document" "access" {
  for_each = toset(var.names)

  dynamic "statement" {
    for_each = length(lookup(var.readers, each.key, [])) > 0 ? [1] : []
    content {
      sid       = "Readers"
      actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
      resources = ["*"]
      principals {
        type        = "AWS"
        identifiers = var.readers[each.key]
      }
    }
  }

  statement {
    sid       = "NobodyElseReadsTheValue"
    effect    = "Deny"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["*"]
    }
    condition {
      test     = "StringNotLike"
      variable = "aws:PrincipalArn"
      values   = concat(lookup(var.readers, each.key, []), [local.break_glass_role])
    }
  }
}

resource "aws_secretsmanager_secret_policy" "this" {
  for_each            = toset(var.names)
  secret_arn          = aws_secretsmanager_secret.this[each.key].arn
  policy              = data.aws_iam_policy_document.access[each.key].json
  block_public_policy = true
}

locals {
  outputs = {
    # The ARN: api-service mounts it as <NAME>_FILE; it is a reference, never the value.
    secret_refs = { for n in var.names : n => aws_secretsmanager_secret.this[n].arn }
  }
}
