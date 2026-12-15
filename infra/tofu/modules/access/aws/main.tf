# AWS implementation of the access module (OPS-02 step 8).
#
# - The operator and read-only support roles. People never hold them directly:
#   each trusts only the IAM Identity Center permission set Aryan names
#   (operator_principals, support_principals; MFA is Identity Center's), for at
#   most an hour. Each gets its Kubernetes group through an EKS access entry
#   whose user name carries the session name, so the cluster's audit log names
#   the person too.
# - The break-glass alert. The role itself is Aryan's, made by hand (#580);
#   this module only watches it, through the organization trail's events on
#   the account's default event bus:
#   1. Every AssumeRole* of the role publishes one message naming the caller
#      (the Identity Center session, so the person) to the alert topic, which
#      emails alert_recipients and which OPS-04's paging integration
#      subscribes to by hand (its address never enters the state).
#   2. Every API call any session of the role makes is kept in the log group
#      /nexgile/<env>/break-glass, and an alarm on it goes to the same topic
#      within about 2 minutes. This also catches a session the first rule
#      cannot see: a console role switch, which AWS does not document as an
#      AssumeRole.
#   STS's global endpoint, IAM and console sign-in record their events in
#   us-east-1, so the same two rules there forward to the environment's
#   region. A session made through another region's STS endpoint is seen by
#   rule 2 once it touches the environment (which lives in its region and
#   us-east-1).
#   AssumeRole is a read-only event, so the rules take every management event
#   (ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS); a plain ENABLED rule
#   would never see it.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  account   = data.aws_caller_identity.current.account_id
  partition = data.aws_partition.current.partition
  region    = data.aws_region.current.region
  # Events of us-east-1 (STS's global endpoint, IAM, console sign-in).
  global_region = "us-east-1"
  forward       = local.region != local.global_region

  cluster_arn     = "arn:${local.partition}:eks:${local.region}:${local.account}:cluster/${var.cluster_id}"
  break_glass_arn = "arn:${local.partition}:iam::${local.account}:role/${var.break_glass_role_name}"
  rds             = "arn:${local.partition}:rds:${local.region}:${local.account}"
  restore_prefix  = "${var.database_id}-restore-"

  # The environment's own log groups: its services' (/nexgile/<env>/...) and
  # the cluster's control plane.
  log_groups = [
    "arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/nexgile/${var.env}/*",
    "arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/aws/eks/${var.cluster_id}/*",
  ]

  # An Identity Center permission set's role in this account: a * only in the
  # path or after the role's name (Identity Center adds a suffix).
  principal_pattern = "^arn:aws[a-z-]*:iam::${local.account}:role/([A-Za-z0-9+=,.@_*-]+/)*[A-Za-z0-9+=,.@_-]{3,}[*]?$"

  roles = merge(
    length(var.operator_principals) > 0 ? { operator = var.operator_principals } : {},
    length(var.support_principals) > 0 ? { support = var.support_principals } : {},
  )

  alarm_name = "nexgile-${var.env}-break-glass-used"
}

# ── The operator and support roles ──────────────────────────────────────────

data "aws_iam_policy_document" "trust" {
  for_each = local.roles
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "AWS"
      identifiers = ["arn:${local.partition}:iam::${local.account}:root"]
    }
    condition {
      test     = "ArnLike"
      variable = "aws:PrincipalArn"
      values   = each.value
    }
  }
}

resource "aws_iam_role" "this" {
  for_each             = local.roles
  name                 = "nexgile-${var.env}-${each.key}"
  description          = "nexgile ${var.env}: the ${each.key} role (OPS-02 step 8), taken from IAM Identity Center"
  assume_role_policy   = data.aws_iam_policy_document.trust[each.key].json
  max_session_duration = 3600
  tags                 = local.tags

  lifecycle {
    precondition {
      condition     = alltrue([for p in each.value : can(regex(local.principal_pattern, p))])
      error_message = "On AWS, operator_principals and support_principals list IAM role ARNs of this account (arn:aws:iam::<account>:role/aws-reserved/sso.amazonaws.com/<region>/AWSReservedSSO_<permission set>_*), with * only in the path or at the end."
    }
  }
}

data "aws_iam_policy_document" "operator" {
  count = contains(keys(local.roles), "operator") ? 1 : 0

  statement {
    sid       = "ReachTheCluster"
    actions   = ["eks:DescribeCluster"]
    resources = [local.cluster_arn]
  }

  # OPS-06: a restore makes a new instance, named <database>-restore-<name>,
  # from the database's backups, and the operator removes it after the drill.
  statement {
    sid     = "RestoreTheDatabaseIntoANewInstance"
    actions = ["rds:RestoreDBInstanceToPointInTime", "rds:RestoreDBInstanceFromDBSnapshot"]
    resources = [
      "${local.rds}:db:${var.database_id}",
      "${local.rds}:db:${local.restore_prefix}*",
      "${local.rds}:snapshot:rds:${var.database_id}-*",
      "${local.rds}:snapshot:${var.database_id}-*",
      "${local.rds}:subgrp:${var.database_id}",
      "${local.rds}:pg:${var.database_id}-*",
      "${local.rds}:og:default:postgres-*",
    ]
  }
  statement {
    sid       = "TagAndRemoveTheRestoredInstances"
    actions   = ["rds:AddTagsToResource", "rds:DeleteDBInstance"]
    resources = ["${local.rds}:db:${local.restore_prefix}*"]
  }
  statement {
    sid       = "SeeTheDatabaseAndItsBackups"
    actions   = ["rds:DescribeDBInstances", "rds:DescribeDBSnapshots", "rds:DescribeDBInstanceAutomatedBackups", "rds:DescribeDBSubnetGroups", "rds:DescribeDBParameterGroups", "rds:ListTagsForResource"]
    resources = ["${local.rds}:*"]
  }
  # RDS uses the data key for the new instance on the operator's behalf only.
  statement {
    sid       = "LetRdsUseTheDataKey"
    actions   = ["kms:CreateGrant", "kms:DescribeKey"]
    resources = [var.data_key_id]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["rds.${local.region}.amazonaws.com"]
    }
  }

  # OPS-06's restore-object.ts: an earlier version copied over the current one.
  dynamic "statement" {
    for_each = length(var.restore_buckets) > 0 ? [1] : []
    content {
      sid       = "RestoreAnObjectsEarlierVersion"
      actions   = ["s3:ListBucketVersions", "s3:GetBucketVersioning"]
      resources = [for b in var.restore_buckets : "arn:${local.partition}:s3:::${b}"]
    }
  }
  dynamic "statement" {
    for_each = length(var.restore_buckets) > 0 ? [1] : []
    content {
      sid       = "CopyTheEarlierVersion"
      actions   = ["s3:GetObjectVersion", "s3:PutObject"]
      resources = [for b in var.restore_buckets : "arn:${local.partition}:s3:::${b}/*"]
    }
  }
  dynamic "statement" {
    for_each = length(var.restore_buckets) > 0 ? [1] : []
    content {
      sid       = "LetS3UseTheDataKey"
      actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
      resources = [var.data_key_id]
      condition {
        test     = "StringEquals"
        variable = "kms:ViaService"
        values   = ["s3.${local.region}.amazonaws.com"]
      }
    }
  }

  statement {
    sid       = "ReadTheLogs"
    actions   = ["logs:FilterLogEvents", "logs:GetLogEvents", "logs:DescribeLogStreams", "logs:StartQuery"]
    resources = local.log_groups
  }
  statement {
    sid       = "FindLogsAndMetrics"
    actions   = ["logs:DescribeLogGroups", "logs:GetQueryResults", "logs:StopQuery", "cloudwatch:GetMetricData", "cloudwatch:ListMetrics", "cloudwatch:DescribeAlarms"]
    resources = ["*"]
  }

  statement {
    sid    = "NeverTheseRights"
    effect = "Deny"
    actions = [
      "secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue", "secretsmanager:UpdateSecret", "secretsmanager:DeleteSecret",
      "ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath", "ssm:StartSession",
      "iam:*",
      "kms:ScheduleKeyDeletion", "kms:DisableKey", "kms:PutKeyPolicy",
      "s3:DeleteBucket", "s3:PutBucketPolicy", "s3:DeleteBucketPolicy", "s3:PutLifecycleConfiguration", "s3:PutBucketVersioning", "s3:DeleteObjectVersion",
      "eks:CreateAccessEntry", "eks:UpdateAccessEntry", "eks:DeleteAccessEntry", "eks:AssociateAccessPolicy", "eks:DisassociateAccessPolicy", "eks:UpdateClusterConfig",
      "rds:ModifyDBInstance", "rds:DeleteDBSnapshot", "rds:DeleteDBInstanceAutomatedBackup",
      "cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "cloudtrail:UpdateTrail", "cloudtrail:PutEventSelectors",
      "events:DeleteRule", "events:DisableRule", "events:PutRule", "events:RemoveTargets", "events:PutTargets",
    ]
    resources = ["*"]
  }
  # The database itself is never removed through this role, only its restores.
  statement {
    sid       = "NeverTheDatabase"
    effect    = "Deny"
    actions   = ["rds:DeleteDBInstance", "rds:StopDBInstance", "rds:RebootDBInstance"]
    resources = ["${local.rds}:db:${var.database_id}"]
  }
}

resource "aws_iam_role_policy" "operator" {
  count  = contains(keys(local.roles), "operator") ? 1 : 0
  name   = "operator"
  role   = aws_iam_role.this["operator"].id
  policy = data.aws_iam_policy_document.operator[0].json
}

# Support sees what exists (AWS's ViewOnlyAccess: no object, secret or log
# content) and reads the logs and metrics; never an object or a secret.
resource "aws_iam_role_policy_attachment" "support_view" {
  count      = contains(keys(local.roles), "support") ? 1 : 0
  role       = aws_iam_role.this["support"].name
  policy_arn = "arn:${local.partition}:iam::aws:policy/job-function/ViewOnlyAccess"
}

data "aws_iam_policy_document" "support" {
  count = contains(keys(local.roles), "support") ? 1 : 0

  statement {
    sid       = "ReachTheCluster"
    actions   = ["eks:DescribeCluster"]
    resources = [local.cluster_arn]
  }
  statement {
    sid       = "ReadTheLogs"
    actions   = ["logs:FilterLogEvents", "logs:GetLogEvents", "logs:DescribeLogStreams", "logs:StartQuery"]
    resources = local.log_groups
  }
  statement {
    sid       = "FindLogsAndMetrics"
    actions   = ["logs:DescribeLogGroups", "logs:GetQueryResults", "logs:StopQuery", "cloudwatch:GetMetricData", "cloudwatch:ListMetrics", "cloudwatch:DescribeAlarms"]
    resources = ["*"]
  }
  statement {
    sid    = "NeverDataOrSecrets"
    effect = "Deny"
    actions = [
      "s3:GetObject", "s3:GetObjectVersion", "s3:GetObjectAttributes", "s3:GetObjectTorrent", "s3:RestoreObject",
      "secretsmanager:GetSecretValue", "ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath", "ssm:StartSession",
      "kms:Decrypt", "kms:GenerateDataKey", "kms:ReEncryptFrom",
      "rds:DownloadDBLogFilePortion", "rds:DownloadCompleteDBLogFile", "rds-db:connect",
      "ec2:GetConsoleOutput", "ec2:GetConsoleScreenshot", "ec2:GetPasswordData",
      "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "support" {
  count  = contains(keys(local.roles), "support") ? 1 : 0
  name   = "support"
  role   = aws_iam_role.this["support"].id
  policy = data.aws_iam_policy_document.support[0].json
}

# ── Their Kubernetes groups ─────────────────────────────────────────────────

# The operator and launch-status groups get only what api-service's
# task_commands grant in the service's namespace (a Role, and the admission
# policy that admits a Job only as the service's own pod with an allowed
# command); support reads the cluster through AWS's view policy, which has no
# Secrets.
# Keyed by role: the keys are known when OpenTofu plans, the ARNs may not be.
locals {
  cluster_entries = merge(
    contains(keys(local.roles), "operator") ? { operator = { arn = aws_iam_role.this["operator"].arn, groups = [local.operator_group] } } : {},
    contains(keys(local.roles), "support") ? { support = { arn = aws_iam_role.this["support"].arn, groups = [] } } : {},
    { launch-status = { arn = var.launch_status_role_id, groups = [local.launch_status_group] } },
    { drift = { arn = var.drift_role_id, groups = [local.drift_group] } },
  )
}

resource "aws_eks_access_entry" "this" {
  for_each          = local.cluster_entries
  cluster_name      = var.cluster_id
  principal_arn     = each.value.arn
  type              = "STANDARD"
  kubernetes_groups = each.value.groups
  user_name         = "nexgile-${each.key}:{{SessionName}}"
  tags              = local.tags

  lifecycle {
    precondition {
      condition     = each.key != "launch-status" || can(regex("^arn:aws[a-z-]*:iam::${local.account}:role/nexgile-${var.env}-launch-status$", var.launch_status_role_id))
      error_message = "On AWS, launch_status_role_id is ci-access's launch-status role in this account (arn:aws:iam::<account>:role/nexgile-<env>-launch-status)."
    }
    precondition {
      condition     = each.key != "drift" || can(regex("^arn:aws[a-z-]*:iam::${local.account}:role/nexgile-${var.env}-drift$", var.drift_role_id))
      error_message = "On AWS, drift_role_id is ci-access's drift role in this account (arn:aws:iam::<account>:role/nexgile-${var.env}-drift)."
    }
  }
}

resource "aws_eks_access_policy_association" "support" {
  count         = contains(keys(local.roles), "support") ? 1 : 0
  cluster_name  = var.cluster_id
  principal_arn = aws_eks_access_entry.this["support"].principal_arn
  policy_arn    = "arn:${local.partition}:eks::aws:cluster-access-policy/AmazonEKSViewPolicy"
  access_scope {
    type = "cluster"
  }
}

# The drift group reads every kind of object the environment's modules keep in
# the cluster, so that the nightly `tofu plan` (OPS-03) can compare them with
# the code; get, list and watch only. Never Secrets: no module keeps one, and
# the deny list of the drift role's AWS policy holds the same line for the
# stores. A new kind in a module needs its line here, or the drift plan fails
# with "forbidden" on it (scripts/__tests__/tofu-modules.test.ts checks that
# this list is exactly the kinds the AWS modules keep).
resource "kubernetes_cluster_role_v1" "drift" {
  metadata {
    name   = "nexgile-drift-reader"
    labels = { "app.kubernetes.io/managed-by" = "opentofu", "nexgile.dev/role" = "drift" }
  }
  dynamic "rule" {
    for_each = local.drift_reads
    content {
      api_groups = [rule.value.group]
      resources  = rule.value.resources
      verbs      = ["get", "list", "watch"]
    }
  }
}

resource "kubernetes_cluster_role_binding_v1" "drift" {
  metadata {
    name   = "nexgile-drift-reader"
    labels = { "app.kubernetes.io/managed-by" = "opentofu", "nexgile.dev/role" = "drift" }
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "ClusterRole"
    name      = kubernetes_cluster_role_v1.drift.metadata[0].name
  }
  subject {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Group"
    name      = local.drift_group
  }
}

locals {
  drift_reads = [
    { group = "", resources = ["namespaces", "serviceaccounts", "services", "configmaps"] },
    { group = "apps", resources = ["deployments"] },
    { group = "autoscaling", resources = ["horizontalpodautoscalers"] },
    { group = "policy", resources = ["poddisruptionbudgets"] },
    { group = "networking.k8s.io", resources = ["networkpolicies"] },
    { group = "rbac.authorization.k8s.io", resources = ["roles", "rolebindings", "clusterroles", "clusterrolebindings"] },
    { group = "storage.k8s.io", resources = ["storageclasses"] },
    { group = "snapshot.storage.k8s.io", resources = ["volumesnapshotclasses"] },
    { group = "admissionregistration.k8s.io", resources = ["validatingadmissionpolicies", "validatingadmissionpolicybindings"] },
    { group = "eks.amazonaws.com", resources = ["nodeclasses", "targetgroupbindings"] },
    { group = "karpenter.sh", resources = ["nodepools"] },
    { group = "secrets-store.csi.x-k8s.io", resources = ["secretproviderclasses"] },
  ]
}

# ── The break-glass alert ───────────────────────────────────────────────────

# The topic's and the log group's key: EventBridge, CloudWatch alarms and
# CloudWatch Logs encrypt with it. EventBridge cannot be held to a source
# condition on an encrypted topic's key, so the service alone is named.
data "aws_iam_policy_document" "alert_key" {
  statement {
    sid       = "TheAccountManagesTheKey"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:${local.partition}:iam::${local.account}:root"]
    }
  }
  statement {
    sid       = "EventBridgeAndAlarmsPublish"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com", "cloudwatch.amazonaws.com"]
    }
  }
  statement {
    sid       = "LogsKeepTheBreakGlassCalls"
    actions   = ["kms:Encrypt*", "kms:Decrypt*", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["logs.${local.region}.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "kms:EncryptionContext:aws:logs:arn"
      values   = ["arn:${local.partition}:logs:${local.region}:${local.account}:log-group:/nexgile/${var.env}/break-glass"]
    }
  }
}

resource "aws_kms_key" "alert" {
  description             = "nexgile ${var.env}: the break-glass alert's topic and log group"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy                  = data.aws_iam_policy_document.alert_key.json
  tags                    = local.tags
}

resource "aws_kms_alias" "alert" {
  name          = "alias/nexgile-${var.env}-break-glass-alert"
  target_key_id = aws_kms_key.alert.key_id
}

resource "aws_sns_topic" "alert" {
  name              = "nexgile-${var.env}-break-glass"
  display_name      = "nexgile ${var.env} break-glass"
  kms_master_key_id = aws_kms_key.alert.arn
  tags              = local.tags
}

resource "aws_cloudwatch_event_rule" "assumed" {
  name           = "nexgile-${var.env}-break-glass-assumed"
  description    = "nexgile ${var.env}: someone took the break-glass role"
  state          = "ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS"
  event_pattern  = local.assumed_pattern
  event_bus_name = "default"
  tags           = local.tags
}

resource "aws_cloudwatch_event_rule" "used" {
  name           = "nexgile-${var.env}-break-glass-used"
  description    = "nexgile ${var.env}: every call a break-glass session makes"
  state          = "ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS"
  event_pattern  = local.used_pattern
  event_bus_name = "default"
  tags           = local.tags
}

locals {
  assumed_pattern = jsonencode({
    source = ["aws.sts"]
    detail = {
      eventName         = ["AssumeRole", "AssumeRoleWithSAML", "AssumeRoleWithWebIdentity"]
      requestParameters = { roleArn = [local.break_glass_arn] }
    }
  })
  used_pattern = jsonencode({
    detail = { userIdentity = { sessionContext = { sessionIssuer = { arn = [local.break_glass_arn] } } } }
  })
}

resource "aws_cloudwatch_event_target" "assumed" {
  rule      = aws_cloudwatch_event_rule.assumed.name
  target_id = "alert"
  arn       = aws_sns_topic.alert.arn
  input_transformer {
    input_paths = {
      who     = "$.detail.userIdentity.arn"
      session = "$.detail.requestParameters.roleSessionName"
      from    = "$.detail.sourceIPAddress"
      at      = "$.detail.eventTime"
      account = "$.account"
      region  = "$.detail.awsRegion"
      event   = "$.detail.eventName"
    }
    input_template = "\"nexgile ${var.env}: <who> took the break-glass role ${var.break_glass_role_name} (<event>, session <session>) from <from> at <at>, account <account>, <region>. Every call it makes is in the log group /nexgile/${var.env}/break-glass. docs/runbooks/security-incident.md\""
  }
}

resource "aws_cloudwatch_log_group" "used" {
  name              = "/nexgile/${var.env}/break-glass"
  retention_in_days = 400
  kms_key_id        = aws_kms_key.alert.arn
  tags              = local.tags
}

data "aws_iam_policy_document" "used_logs" {
  statement {
    sid       = "EventBridgeKeepsTheBreakGlassCalls"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.used.arn}:*"]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com", "delivery.logs.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_event_rule.used.arn]
    }
  }
}

resource "aws_cloudwatch_log_resource_policy" "used" {
  policy_name     = "nexgile-${var.env}-break-glass"
  policy_document = data.aws_iam_policy_document.used_logs.json
}

resource "aws_cloudwatch_event_target" "used" {
  rule       = aws_cloudwatch_event_rule.used.name
  target_id  = "log"
  arn        = aws_cloudwatch_log_group.used.arn
  depends_on = [aws_cloudwatch_log_resource_policy.used]
}

# Any call in a minute raises the alarm, once, until the calls stop.
resource "aws_cloudwatch_metric_alarm" "used" {
  alarm_name          = local.alarm_name
  alarm_description   = "nexgile ${var.env}: the break-glass role ${var.break_glass_role_name} is in use. Who and what: the log group /nexgile/${var.env}/break-glass. docs/runbooks/security-incident.md"
  namespace           = "AWS/Logs"
  metric_name         = "IncomingLogEvents"
  dimensions          = { LogGroupName = aws_cloudwatch_log_group.used.name }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alert.arn]
  tags                = local.tags
}

data "aws_iam_policy_document" "alert_topic" {
  statement {
    sid       = "TheRulePublishes"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alert.arn]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_event_rule.assumed.arn]
    }
  }
  statement {
    sid       = "TheAlarmPublishes"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alert.arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = ["arn:${local.partition}:cloudwatch:${local.region}:${local.account}:alarm:${local.alarm_name}"]
    }
  }
}

resource "aws_sns_topic_policy" "alert" {
  arn    = aws_sns_topic.alert.arn
  policy = data.aws_iam_policy_document.alert_topic.json
}

resource "aws_sns_topic_subscription" "email" {
  for_each  = toset(var.alert_recipients)
  topic_arn = aws_sns_topic.alert.arn
  protocol  = "email"
  endpoint  = each.value
}

# us-east-1's events, forwarded to this region's bus, where the rules above
# take them.
data "aws_iam_policy_document" "forward_trust" {
  count = local.forward ? 1 : 0
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account]
    }
  }
}

resource "aws_iam_role" "forward" {
  count              = local.forward ? 1 : 0
  name               = "nexgile-${var.env}-break-glass-forward"
  description        = "nexgile ${var.env}: EventBridge forwards us-east-1's break-glass events to ${local.region}"
  assume_role_policy = data.aws_iam_policy_document.forward_trust[0].json
  tags               = local.tags
}

resource "aws_iam_role_policy" "forward" {
  count = local.forward ? 1 : 0
  name  = "forward"
  role  = aws_iam_role.forward[0].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Sid = "ToThisRegionsBus", Effect = "Allow", Action = "events:PutEvents", Resource = "arn:${local.partition}:events:${local.region}:${local.account}:event-bus/default" }]
  })
}

resource "aws_cloudwatch_event_rule" "global" {
  for_each       = local.forward ? { assumed = local.assumed_pattern, used = local.used_pattern } : {}
  region         = local.global_region
  name           = "nexgile-${var.env}-break-glass-${each.key}"
  description    = "nexgile ${var.env}: us-east-1's break-glass events, to ${local.region}"
  state          = "ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS"
  event_pattern  = each.value
  event_bus_name = "default"
  tags           = local.tags
}

resource "aws_cloudwatch_event_target" "global" {
  for_each  = local.forward ? toset(["assumed", "used"]) : toset([])
  region    = local.global_region
  rule      = aws_cloudwatch_event_rule.global[each.key].name
  target_id = "to-${local.region}"
  arn       = "arn:${local.partition}:events:${local.region}:${local.account}:event-bus/default"
  role_arn  = aws_iam_role.forward[0].arn
}

locals {
  outputs = {
    operator_role_id     = try(aws_iam_role.this["operator"].arn, "")
    support_role_id      = try(aws_iam_role.this["support"].arn, "")
    break_glass_alert_id = aws_sns_topic.alert.arn
  }
}
