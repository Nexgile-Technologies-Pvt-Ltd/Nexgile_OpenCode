# CloudWatch, Route 53 and EventBridge for the watch module (CTL-10). An alarm
# tells only a topic of its own region, and Route 53's checks are measured in
# us-east-1, so both regions have a topic and a person confirms each of them.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  account   = data.aws_caller_identity.current.account_id
  partition = data.aws_partition.current.partition
  region    = data.aws_region.current.region
  outside   = "us-east-1"
  regions   = toset([local.region, local.outside])
  name      = "nexgile-${var.env}"

  database_alarms = {
    database-storage = {
      metric     = "FreeStorageSpace"
      operator   = "LessThanThreshold"
      threshold  = var.database_storage_gb * 1024 * 1024 * 1024 * local.lines.database_free_storage_percent / 100
      statistic  = "Minimum"
      said       = "less than ${local.lines.database_free_storage_percent} percent of the first size of the database's disk is free"
      on_no_data = "missing"
    }
    database-cpu = {
      metric     = "CPUUtilization"
      operator   = "GreaterThanThreshold"
      threshold  = local.lines.database_cpu_percent
      statistic  = "Average"
      said       = "the database has used more than ${local.lines.database_cpu_percent} percent of its processors for ${local.lines.minutes} minutes"
      on_no_data = "missing"
    }
  }
  # What a service says by itself, as events.
  events = {
    database-event = {
      said    = "the database changed over to its standby, failed, or ran out of space"
      pattern = { source = ["aws.rds"], "detail-type" = ["RDS DB Instance Event"], detail = { SourceIdentifier = [var.database_id], EventCategories = ["failover", "failure", "low storage", "recovery"] } }
    }
    backup-failed = {
      said    = "a backup of the database, or its copy in the second region, was not made"
      pattern = { source = ["aws.backup"], "detail-type" = ["Backup Job State Change", "Copy Job State Change"], detail = { state = ["FAILED", "ABORTED", "EXPIRED"] } }
    }
  }
}

# The topics are encrypted with a key of their own: Amazon's own key for SNS does
# not let an alarm or a rule write.
data "aws_iam_policy_document" "key" {
  statement {
    sid       = "TheAccountManagesIt"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:${local.partition}:iam::${local.account}:root"]
    }
  }
  statement {
    sid       = "AlarmsAndRulesPublish"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com", "events.amazonaws.com"]
    }
  }
}

resource "aws_kms_key" "watch" {
  for_each                = local.regions
  region                  = each.key
  description             = "nexgile ${var.env}: what the cloud sees of the installation"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy                  = data.aws_iam_policy_document.key.json
  tags                    = local.tags
}

resource "aws_kms_alias" "watch" {
  for_each      = local.regions
  region        = each.key
  name          = "alias/${local.name}-watch"
  target_key_id = aws_kms_key.watch[each.key].key_id
}

resource "aws_sns_topic" "watch" {
  for_each          = local.regions
  region            = each.key
  name              = "${local.name}-watch"
  display_name      = "${local.name} watch"
  kms_master_key_id = aws_kms_key.watch[each.key].arn
  tags              = local.tags
}

data "aws_iam_policy_document" "topic" {
  for_each = local.regions
  statement {
    sid       = "AlarmsAndRulesPublish"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.watch[each.key].arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com", "events.amazonaws.com"]
    }
    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values = [
        "arn:${local.partition}:cloudwatch:${each.key}:${local.account}:alarm:${local.name}-*",
        "arn:${local.partition}:events:${each.key}:${local.account}:rule/${local.name}-*",
      ]
    }
  }
}

resource "aws_sns_topic_policy" "watch" {
  for_each = local.regions
  region   = each.key
  arn      = aws_sns_topic.watch[each.key].arn
  policy   = data.aws_iam_policy_document.topic[each.key].json
}

resource "aws_sns_topic_subscription" "email" {
  for_each  = { for pair in setproduct(local.regions, toset(var.alert_recipients)) : join(" ", pair) => { region = pair[0], email = pair[1] } }
  region    = each.value.region
  topic_arn = aws_sns_topic.watch[each.value.region].arn
  protocol  = "email"
  endpoint  = each.value.email
}

# ── From outside ────────────────────────────────────────────────────────────

resource "aws_route53_health_check" "app" {
  type              = "HTTPS"
  fqdn              = var.app_host
  port              = 443
  resource_path     = local.probe.path
  request_interval  = local.probe.every_seconds
  failure_threshold = local.probe.failures
  enable_sni        = true
  tags              = merge(local.tags, { Name = "${local.name}-app-answers" })
}

resource "aws_cloudwatch_metric_alarm" "app_answers" {
  region              = local.outside
  alarm_name          = "${local.name}-app-answers"
  alarm_description   = "nexgile ${var.env}: https://${var.app_host} does not answer, asked from several places of the world."
  namespace           = "AWS/Route53"
  metric_name         = "HealthCheckStatus"
  dimensions          = { HealthCheckId = aws_route53_health_check.app.id }
  statistic           = "Minimum"
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  period              = 60
  evaluation_periods  = 2
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.watch[local.outside].arn]
  ok_actions          = [aws_sns_topic.watch[local.outside].arn]
  tags                = local.tags
}

# ── The database ────────────────────────────────────────────────────────────

resource "aws_cloudwatch_metric_alarm" "database" {
  for_each            = local.database_alarms
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = "nexgile ${var.env}: ${each.value.said}."
  namespace           = "AWS/RDS"
  metric_name         = each.value.metric
  dimensions          = { DBInstanceIdentifier = var.database_id }
  statistic           = each.value.statistic
  comparison_operator = each.value.operator
  threshold           = each.value.threshold
  period              = 300
  evaluation_periods  = local.lines.minutes / 5
  treat_missing_data  = each.value.on_no_data
  alarm_actions       = [aws_sns_topic.watch[local.region].arn]
  ok_actions          = [aws_sns_topic.watch[local.region].arn]
  tags                = local.tags
}

resource "aws_cloudwatch_event_rule" "said" {
  for_each      = local.events
  name          = "${local.name}-${each.key}"
  description   = "nexgile ${var.env}: ${each.value.said}"
  event_pattern = jsonencode(each.value.pattern)
  tags          = local.tags
}

resource "aws_cloudwatch_event_target" "said" {
  for_each  = local.events
  rule      = aws_cloudwatch_event_rule.said[each.key].name
  target_id = "watch"
  arn       = aws_sns_topic.watch[local.region].arn
}

locals {
  outputs = {
    watched = concat(["app-answers"], keys(local.database_alarms), keys(local.events))
  }
}
