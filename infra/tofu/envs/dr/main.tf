# The DR environment (OPS-06 steps 4 and 10, docs/cloud/backups.md "Accounts
# and regions"): the isolated account nexgile-dr in the backup region, where
# the monthly production drills restore a copy of the database. A drill's copy
# carries the tag nexgile:drill = true and lives at most max_age_hours (24).
#
# This environment holds what deletes it: the role of the hourly clean-up
# workflow (.github/workflows/dr-cleanup.yml, a patch on #580 F, as workflow
# files are the owner's to push), which runs infra/dr/cleanup-drill.ts. The
# role
#
# - trusts only that workflow's GitHub environment (no wildcard), so no other
#   job of the repository can take it;
# - may list the account's database instances and manual snapshots, and delete
#   only those tagged nexgile:drill = true, so an incident's restore (tagged
#   nexgile:dr-restore only) stays until a person deletes it;
# - is denied tagging (so it cannot mark something else as a drill), creating,
#   restoring, copying or sharing a database or snapshot, and every read of a
#   bucket, a secret or a key.
#
# The drills' network and the operators who restore into this account wait on
# the account (#580 A) and the people (#580 E).

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  partition = data.aws_partition.current.partition
  account   = data.aws_caller_identity.current.account_id
  region    = data.aws_region.current.region
  tags      = merge(var.tags, { "nexgile:env" = "dr", "nexgile:service" = "dr-drill" })

  oidc_issuer = "https://token.actions.githubusercontent.com"
  # The `sub` claim of a job in the clean-up workflow's GitHub environment.
  cleanup_subject = "repo:${var.repository}:environment:${var.github_environment}"

  rds       = "arn:${local.partition}:rds:${local.region}:${local.account}"
  drill_tag = "nexgile:drill"
  instances = "${local.rds}:db:*"
  snapshots = "${local.rds}:snapshot:*"
  never_more = [
    "rds:AddTagsToResource", "rds:RemoveTagsFromResource",
    "rds:CreateDBInstance", "rds:CreateDBSnapshot", "rds:ModifyDBInstance", "rds:ModifyDBSnapshotAttribute",
    "rds:RestoreDBInstanceFromDBSnapshot", "rds:RestoreDBInstanceToPointInTime", "rds:RestoreDBInstanceFromS3",
    "rds:CopyDBSnapshot", "rds:StartExportTask",
    "s3:GetObject", "s3:GetObjectVersion", "s3:ListBucket",
    "secretsmanager:GetSecretValue", "kms:Decrypt", "iam:PassRole",
  ]
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = local.oidc_issuer
  client_id_list = ["sts.amazonaws.com"]
  tags           = local.tags
}

data "aws_iam_policy_document" "cleanup_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [local.cleanup_subject]
    }
  }
}

resource "aws_iam_role" "cleanup" {
  name                 = "nexgile-dr-drill-cleanup"
  description          = "OPS-06: the hourly clean-up of drill copies (infra/dr/cleanup-drill.ts); deletes only what is tagged nexgile:drill = true"
  assume_role_policy   = data.aws_iam_policy_document.cleanup_trust.json
  max_session_duration = 3600
  tags                 = local.tags
}

data "aws_iam_policy_document" "cleanup" {
  statement {
    sid       = "SeeTheDrills"
    effect    = "Allow"
    actions   = ["rds:DescribeDBInstances", "rds:DescribeDBSnapshots", "rds:ListTagsForResource"]
    resources = [local.instances, local.snapshots]
  }
  statement {
    sid       = "DeleteOnlyADrillInstance"
    effect    = "Allow"
    actions   = ["rds:DeleteDBInstance"]
    resources = [local.instances]
    condition {
      test     = "StringEquals"
      variable = "rds:db-tag/${local.drill_tag}"
      values   = ["true"]
    }
  }
  statement {
    sid       = "DeleteOnlyADrillSnapshot"
    effect    = "Allow"
    actions   = ["rds:DeleteDBSnapshot"]
    resources = [local.snapshots]
    condition {
      test     = "StringEquals"
      variable = "rds:snapshot-tag/${local.drill_tag}"
      values   = ["true"]
    }
  }
  statement {
    sid       = "NothingElse"
    effect    = "Deny"
    actions   = local.never_more
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "cleanup" {
  name   = "drill-cleanup"
  role   = aws_iam_role.cleanup.id
  policy = data.aws_iam_policy_document.cleanup.json
}
