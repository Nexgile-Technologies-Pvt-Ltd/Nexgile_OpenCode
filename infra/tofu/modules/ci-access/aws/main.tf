# AWS implementation of the ci-access module (OPS-02 M4): GitHub Actions gets a
# role through OIDC, never a stored key. The deploy role trusts exactly
# repo:<owner>/<name>:environment:<env>, so a staging job can never get the
# production role. Its rights are those of a deploy (push an image, upload the
# web build, invalidate the CDN, reach the environment's cluster), and it is
# explicitly denied reading a secret's value, changing IAM, scheduling a key's
# deletion and deleting the database or a bucket. OPS-10's launch-status role
# trusts only <env>-launch-status and may only reach the cluster and read the
# task's log. OPS-06's DR drill role (staging only) trusts only <env>-dr-drill
# and may only start the drill's job and read its log. OPS-03's drift role
# trusts only <env>-drift and reads what a plan's refresh reads (AWS's
# ReadOnlyAccess), with every read of data denied: no object, secret value,
# parameter value, log event, queue message, table item, or decryption.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  account   = data.aws_caller_identity.current.account_id
  partition = data.aws_partition.current.partition
  region    = data.aws_region.current.region
  cluster   = "arn:${local.partition}:eks:${local.region}:${local.account}:cluster/nexgile-${var.env}"
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = local.oidc_issuer
  client_id_list = ["sts.amazonaws.com"]
  tags           = local.tags
}

data "aws_iam_policy_document" "trust" {
  for_each = merge({
    deploy        = local.oidc_subject
    launch-status = local.launch_status_oidc_subject
    drift         = local.drift_oidc_subject
  }, local.dr_drill ? { dr-drill = local.dr_drill_oidc_subject } : {})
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
      values   = [each.value]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "nexgile-${var.env}-deploy"
  assume_role_policy   = data.aws_iam_policy_document.trust["deploy"].json
  max_session_duration = var.max_session_seconds
  tags                 = local.tags
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "PushImages"
    actions   = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:DescribeImages"]
    resources = ["arn:${local.partition}:ecr:${local.region}:${local.account}:repository/nexgile-${var.env}/*"]
  }
  statement {
    sid       = "LogInToTheRegistry"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid       = "UploadTheWebBuild"
    actions   = ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = flatten([for b in ["web-static", "web-frames"] : ["arn:${local.partition}:s3:::nexgile-${var.env}-${b}", "arn:${local.partition}:s3:::nexgile-${var.env}-${b}/*"]])
  }
  statement {
    sid       = "InvalidateTheCdn"
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = ["arn:${local.partition}:cloudfront::${local.account}:distribution/*"]
    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/nexgile:env"
      values   = [var.env]
    }
  }
  statement {
    sid       = "ReachTheCluster"
    actions   = ["eks:DescribeCluster"]
    resources = [local.cluster]
  }
  statement {
    sid    = "NeverTheseRights"
    effect = "Deny"
    actions = [
      "secretsmanager:GetSecretValue",
      "iam:Put*Policy", "iam:Attach*Policy", "iam:Detach*Policy", "iam:Delete*Policy", "iam:CreatePolicy*", "iam:UpdateAssumeRolePolicy", "iam:CreateRole", "iam:DeleteRole",
      "kms:ScheduleKeyDeletion", "kms:DisableKey", "kms:PutKeyPolicy",
      "rds:DeleteDBInstance", "rds:DeleteDBCluster", "rds:ModifyDBInstance",
      "s3:DeleteBucket", "s3:PutBucketPolicy", "s3:DeleteBucketPolicy", "s3:PutLifecycleConfiguration",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}

resource "aws_iam_role" "launch_status" {
  name                 = "nexgile-${var.env}-launch-status"
  assume_role_policy   = data.aws_iam_policy_document.trust["launch-status"].json
  max_session_duration = 3600
  tags                 = local.tags
}

data "aws_iam_policy_document" "launch_status" {
  statement {
    sid       = "ReachTheCluster"
    actions   = ["eks:DescribeCluster"]
    resources = [local.cluster]
  }
  statement {
    sid       = "ReadTheTaskLog"
    actions   = ["logs:GetLogEvents", "logs:FilterLogEvents", "logs:DescribeLogStreams"]
    resources = ["arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/nexgile/${var.env}/launch-status:*"]
  }
}

resource "aws_iam_role_policy" "launch_status" {
  name   = "launch-status"
  role   = aws_iam_role.launch_status.id
  policy = data.aws_iam_policy_document.launch_status.json
}

resource "aws_iam_role" "dr_drill" {
  count                = local.dr_drill ? 1 : 0
  name                 = "nexgile-${var.env}-dr-drill"
  assume_role_policy   = data.aws_iam_policy_document.trust["dr-drill"].json
  max_session_duration = 3600
  tags                 = local.tags
}

data "aws_iam_policy_document" "dr_drill" {
  count = local.dr_drill ? 1 : 0
  dynamic "statement" {
    for_each = var.dr_drill_permissions
    content {
      sid       = statement.value.sid
      effect    = statement.value.effect
      actions   = statement.value.actions
      resources = statement.value.resources
      dynamic "condition" {
        for_each = statement.value.conditions
        content {
          test     = condition.value.test
          variable = condition.value.variable
          values   = condition.value.values
        }
      }
    }
  }
}

resource "aws_iam_role_policy" "dr_drill" {
  count  = local.dr_drill ? 1 : 0
  name   = "dr-drill"
  role   = aws_iam_role.dr_drill[0].id
  policy = data.aws_iam_policy_document.dr_drill[0].json
}

resource "aws_iam_role" "drift" {
  name                 = "nexgile-${var.env}-drift"
  assume_role_policy   = data.aws_iam_policy_document.trust["drift"].json
  max_session_duration = 3600
  tags                 = local.tags
}

# What `tofu plan` refreshes: every resource's settings (Describe, Get, List)
resource "aws_iam_role_policy_attachment" "drift_read_only" {
  role       = aws_iam_role.drift.name
  policy_arn = "arn:${local.partition}:iam::aws:policy/ReadOnlyAccess"
}

# ...and none of the data those resources hold. A refresh never needs these:
# the state it compares against is read with envs/ops' state-reader role.
data "aws_iam_policy_document" "drift" {
  statement {
    sid    = "NeverTheData"
    effect = "Deny"
    actions = [
      "s3:GetObject", "s3:GetObjectVersion", "s3:GetObjectTorrent", "s3:GetObjectVersionTorrent",
      "secretsmanager:GetSecretValue", "ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath", "ssm:GetParameterHistory",
      "kms:Decrypt", "kms:GenerateDataKey*", "kms:ReEncrypt*",
      "logs:GetLogEvents", "logs:FilterLogEvents", "logs:StartQuery", "logs:GetQueryResults", "logs:StartLiveTail",
      "sqs:ReceiveMessage", "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan",
      "rds-data:*", "rds:DownloadDBLogFilePortion", "rds:DownloadCompleteDBLogFile",
      "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage", "lambda:GetFunction",
      "kinesis:GetRecords", "athena:GetQueryResults", "glacier:GetJobOutput",
      "ec2:GetPasswordData", "ec2:GetConsoleOutput", "ec2:GetConsoleScreenshot",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "drift" {
  name   = "drift"
  role   = aws_iam_role.drift.id
  policy = data.aws_iam_policy_document.drift.json
}

locals {
  outputs = {
    deploy_role_id        = aws_iam_role.deploy.arn
    deploy_principal_id   = aws_iam_role.deploy.arn
    launch_status_role_id = aws_iam_role.launch_status.arn
    dr_drill_role_id      = local.dr_drill ? aws_iam_role.dr_drill[0].arn : ""
    drift_role_id         = aws_iam_role.drift.arn
  }
}
