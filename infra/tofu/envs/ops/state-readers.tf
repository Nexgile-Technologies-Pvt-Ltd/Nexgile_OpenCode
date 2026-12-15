# OPS-03: the nightly drift check (.github/workflows/cloud-drift.yml) plans
# staging and production against their state, which lives here. A job of the
# GitHub environment <env>-drift takes <env>'s read-only drift role in that
# environment's account (ci-access) and, in this account,
# nexgile-ops-<env>-state-reader: it may read <env>/terraform.tfstate and
# decrypt it through S3, and nothing else. No write, so no lock (the job plans
# with -lock=false), and never another environment's state.

# (data.aws_partition.current is audit.tf's)

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
  tags           = merge(var.tags, { "nexgile:env" = local.env, "nexgile:service" = "ci-access" })
}

data "aws_iam_policy_document" "state_reader_trust" {
  for_each = toset(var.drift_environments)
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
      values   = ["repo:${var.repository}:environment:${each.key}-drift"]
    }
  }
}

resource "aws_iam_role" "state_reader" {
  for_each             = toset(var.drift_environments)
  name                 = "nexgile-ops-${each.key}-state-reader"
  assume_role_policy   = data.aws_iam_policy_document.state_reader_trust[each.key].json
  max_session_duration = 3600
  tags                 = merge(var.tags, { "nexgile:env" = local.env, "nexgile:service" = "ci-access" })
}

data "aws_iam_policy_document" "state_reader" {
  for_each = toset(var.drift_environments)
  statement {
    sid       = "ReadTheEnvironmentsState"
    actions   = ["s3:GetObject"]
    resources = ["arn:${data.aws_partition.current.partition}:s3:::${module.state.bucket_names["tofu-state"]}/${each.key}/terraform.tfstate"]
  }
  # The backend lists the bucket for workspaces and the lock file: key names only
  statement {
    sid       = "ListTheStateBucket"
    actions   = ["s3:ListBucket"]
    resources = ["arn:${data.aws_partition.current.partition}:s3:::${module.state.bucket_names["tofu-state"]}"]
  }
  statement {
    sid       = "DecryptThroughS3"
    actions   = ["kms:Decrypt"]
    resources = [module.kms.key_ids["data"]]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["s3.${var.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "state_reader" {
  for_each = toset(var.drift_environments)
  name     = "state-reader"
  role     = aws_iam_role.state_reader[each.key].id
  policy   = data.aws_iam_policy_document.state_reader[each.key].json
}
