# Tests of the AWS access folder (OPS-02 step 8) on a mocked provider: no account.

mock_provider "kubernetes" {}

mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-operator"
    }
  }
  mock_resource "aws_sns_topic" {
    defaults = {
      arn = "arn:aws:sns:us-east-2:111111111111:nexgile-staging-break-glass"
    }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn = "arn:aws:kms:us-east-2:111111111111:key/00000000-0000-0000-0000-000000000001"
    }
  }
  mock_resource "aws_cloudwatch_event_rule" {
    defaults = {
      arn = "arn:aws:events:us-east-2:111111111111:rule/nexgile-staging-break-glass-assumed"
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:us-east-2:111111111111:log-group:/nexgile/staging/break-glass"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "111111111111"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
  cluster_id            = "nexgile-staging"
  operator_principals   = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_NexgileOperator_*"]
  support_principals    = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_NexgileSupport_*"]
  launch_status_role_id = "arn:aws:iam::111111111111:role/nexgile-staging-launch-status"
  drift_role_id         = "arn:aws:iam::111111111111:role/nexgile-staging-drift"
  alert_recipients      = ["ops@example.com", "oncall@example.com"]
  data_key_id           = "arn:aws:kms:us-east-2:111111111111:key/00000000-0000-0000-0000-00000000da7a"
  database_id           = "nexgile-staging-postgres"
  restore_buckets       = ["nexgile-staging-objects"]
}

run "each_role_trusts_only_its_identity_center_permission_set_for_an_hour" {
  command = plan

  assert {
    condition     = toset(keys(aws_iam_role.this)) == toset(["operator", "support"]) && aws_iam_role.this["operator"].name == "nexgile-staging-operator" && aws_iam_role.this["support"].name == "nexgile-staging-support"
    error_message = "The operator and support roles, each named for the environment."
  }
  assert {
    condition     = alltrue([for r in aws_iam_role.this : r.max_session_duration == 3600])
    error_message = "A session lasts at most an hour."
  }
  assert {
    condition = alltrue([for k, p in { operator = var.operator_principals, support = var.support_principals } :
      length(data.aws_iam_policy_document.trust[k].statement) == 1 &&
      data.aws_iam_policy_document.trust[k].statement[0].actions == toset(["sts:AssumeRole"]) &&
      one(data.aws_iam_policy_document.trust[k].statement[0].principals).identifiers == toset(["arn:aws:iam::111111111111:root"]) &&
      length(data.aws_iam_policy_document.trust[k].statement[0].condition) == 1 &&
      one(data.aws_iam_policy_document.trust[k].statement[0].condition).test == "ArnLike" &&
      one(data.aws_iam_policy_document.trust[k].statement[0].condition).variable == "aws:PrincipalArn" &&
      one(data.aws_iam_policy_document.trust[k].statement[0].condition).values == tolist(p)
    ])
    error_message = "Each role trusts the account only for the principals named for it, never the other role's."
  }
}

run "the_operator_restores_into_new_instances_only" {
  command = plan

  assert {
    condition = one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "RestoreTheDatabaseIntoANewInstance"]).resources == toset([
      "arn:aws:rds:us-east-2:111111111111:db:nexgile-staging-postgres",
      "arn:aws:rds:us-east-2:111111111111:db:nexgile-staging-postgres-restore-*",
      "arn:aws:rds:us-east-2:111111111111:snapshot:rds:nexgile-staging-postgres-*",
      "arn:aws:rds:us-east-2:111111111111:snapshot:nexgile-staging-postgres-*",
      "arn:aws:rds:us-east-2:111111111111:subgrp:nexgile-staging-postgres",
      "arn:aws:rds:us-east-2:111111111111:pg:nexgile-staging-postgres-*",
      "arn:aws:rds:us-east-2:111111111111:og:default:postgres-*",
    ])
    error_message = "A restore reads the database's backups and makes only <database>-restore-* instances."
  }
  assert {
    condition     = one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "TagAndRemoveTheRestoredInstances"]).resources == toset(["arn:aws:rds:us-east-2:111111111111:db:nexgile-staging-postgres-restore-*"])
    error_message = "The operator tags and removes only the restored instances."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.operator[0].statement :
      s.effect == "Deny" && s.resources == toset(["arn:aws:rds:us-east-2:111111111111:db:nexgile-staging-postgres"]) && contains(s.actions, "rds:DeleteDBInstance")
    ])
    error_message = "The database itself is never removed through the operator role."
  }
  assert {
    condition = alltrue([for s in data.aws_iam_policy_document.operator[0].statement :
      s.effect == "Deny" || !anytrue([for r in s.resources : strcontains(r, ":db:") && !endswith(r, ":db:nexgile-staging-postgres") && !endswith(r, ":db:nexgile-staging-postgres-restore-*")])
    ])
    error_message = "No statement allows another database instance."
  }
  assert {
    condition = one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "LetRdsUseTheDataKey"]).resources == toset([var.data_key_id]) && anytrue([
      for c in one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "LetRdsUseTheDataKey"]).condition : c.variable == "kms:ViaService" && c.values == tolist(["rds.us-east-2.amazonaws.com"])
    ])
    error_message = "The data key is used for a restore through RDS only."
  }
}

run "the_operator_never_reads_a_secret_or_touches_iam" {
  command = plan

  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.operator[0].statement : s.effect == "Deny" && s.resources == toset(["*"]) && alltrue([
      for a in [
        "secretsmanager:GetSecretValue", "ssm:GetParameter", "ssm:StartSession", "iam:*", "kms:ScheduleKeyDeletion", "kms:PutKeyPolicy",
        "s3:DeleteBucket", "s3:PutBucketPolicy", "s3:DeleteObjectVersion", "eks:CreateAccessEntry", "eks:AssociateAccessPolicy",
        "cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "events:DisableRule", "events:DeleteRule", "events:RemoveTargets",
      ] : contains(s.actions, a)
    ])])
    error_message = "The operator may not read a secret, change IAM, a key, a bucket's policy, the cluster's access, the trail or the break-glass rules."
  }
  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.operator[0].statement : s.effect == "Deny" || !anytrue([for a in s.actions : startswith(a, "secretsmanager:") || startswith(a, "iam:") || startswith(a, "ssm:")])])
    error_message = "No statement allows secrets, IAM or SSM."
  }
  assert {
    condition     = one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "ReachTheCluster"]).resources == toset(["arn:aws:eks:us-east-2:111111111111:cluster/nexgile-staging"])
    error_message = "The operator reaches the environment's cluster only."
  }
}

run "the_operator_copies_object_versions_in_the_restore_buckets_only" {
  command = plan

  assert {
    condition     = one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "CopyTheEarlierVersion"]).resources == toset(["arn:aws:s3:::nexgile-staging-objects/*"]) && one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "CopyTheEarlierVersion"]).actions == toset(["s3:GetObjectVersion", "s3:PutObject"])
    error_message = "An earlier version is read and copied over in the objects bucket only."
  }
  assert {
    condition     = one([for s in data.aws_iam_policy_document.operator[0].statement : s if s.sid == "RestoreAnObjectsEarlierVersion"]).resources == toset(["arn:aws:s3:::nexgile-staging-objects"])
    error_message = "Versions are listed in the objects bucket only."
  }
}

run "without_restore_buckets_the_operator_has_no_bucket_right" {
  command = plan
  variables {
    restore_buckets = []
  }

  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.operator[0].statement : s.effect == "Deny" || !anytrue([for a in s.actions : startswith(a, "s3:")])])
    error_message = "No bucket to restore into: no S3 right."
  }
}

run "support_sees_resources_logs_and_metrics_but_never_data_or_secrets" {
  command = plan

  assert {
    condition     = aws_iam_role_policy_attachment.support_view[0].policy_arn == "arn:aws:iam::aws:policy/job-function/ViewOnlyAccess"
    error_message = "Support gets AWS's ViewOnlyAccess, which reads no object, secret or log content."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.support[0].statement : s.effect == "Deny" && s.resources == toset(["*"]) && alltrue([
      for a in ["s3:GetObject", "s3:GetObjectVersion", "secretsmanager:GetSecretValue", "kms:Decrypt", "rds:DownloadDBLogFilePortion", "rds-db:connect", "ssm:StartSession"] : contains(s.actions, a)
    ])])
    error_message = "Support may never read an object, a secret, the database's own logs or the database."
  }
  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.support[0].statement : s.effect == "Deny" || !anytrue([for a in s.actions : startswith(a, "s3:") || startswith(a, "secretsmanager:") || startswith(a, "kms:") || startswith(a, "rds:")])])
    error_message = "Support's own statements allow nothing on buckets, secrets, keys or the database."
  }
  assert {
    condition = one([for s in data.aws_iam_policy_document.support[0].statement : s if s.sid == "ReadTheLogs"]).resources == toset([
      "arn:aws:logs:us-east-2:111111111111:log-group:/nexgile/staging/*",
      "arn:aws:logs:us-east-2:111111111111:log-group:/aws/eks/nexgile-staging/*",
    ])
    error_message = "Support reads the environment's own log groups only."
  }
}

run "each_role_has_its_kubernetes_group_and_its_session_in_the_audit_log" {
  command = plan

  assert {
    condition     = toset(keys(aws_eks_access_entry.this)) == toset(["operator", "support", "launch-status", "drift"])
    error_message = "Operator, support, launch-status and drift each get an access entry."
  }
  assert {
    condition     = aws_eks_access_entry.this["operator"].kubernetes_groups == toset(["nexgile:operators"]) && aws_eks_access_entry.this["launch-status"].kubernetes_groups == toset(["nexgile:launch-status"]) && length(aws_eks_access_entry.this["support"].kubernetes_groups) == 0
    error_message = "Operators and launch status get their own groups (api-service's task_commands); support none."
  }
  assert {
    condition     = aws_eks_access_entry.this["launch-status"].principal_arn == var.launch_status_role_id
    error_message = "The launch-status entry is ci-access's role."
  }
  assert {
    condition     = alltrue([for k, e in aws_eks_access_entry.this : e.user_name == "nexgile-${k}:{{SessionName}}" && e.type == "STANDARD" && e.cluster_name == "nexgile-staging"])
    error_message = "Each entry's user name carries the session name, so the cluster's audit log names the person."
  }
  assert {
    condition     = aws_eks_access_policy_association.support[0].policy_arn == "arn:aws:eks::aws:cluster-access-policy/AmazonEKSViewPolicy" && aws_eks_access_policy_association.support[0].access_scope[0].type == "cluster"
    error_message = "Support reads the cluster through AWS's view policy, which has no Secrets."
  }
}

run "taking_the_break_glass_role_publishes_a_message_naming_the_person" {
  command = plan

  assert {
    condition     = aws_cloudwatch_event_rule.assumed.state == "ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS" && aws_cloudwatch_event_rule.assumed.event_bus_name == "default"
    error_message = "AssumeRole is a read-only event: only a rule that takes every management event sees it."
  }
  assert {
    condition = jsondecode(aws_cloudwatch_event_rule.assumed.event_pattern) == {
      source = ["aws.sts"]
      detail = {
        eventName         = ["AssumeRole", "AssumeRoleWithSAML", "AssumeRoleWithWebIdentity"]
        requestParameters = { roleArn = ["arn:aws:iam::111111111111:role/nexgile-break-glass"] }
      }
    }
    error_message = "The rule matches every way of taking the break-glass role, and only that role."
  }
  assert {
    condition     = aws_cloudwatch_event_target.assumed.arn == aws_sns_topic.alert.arn && aws_cloudwatch_event_target.assumed.input_transformer[0].input_paths["who"] == "$.detail.userIdentity.arn" && aws_cloudwatch_event_target.assumed.input_transformer[0].input_paths["session"] == "$.detail.requestParameters.roleSessionName"
    error_message = "The message names the caller (the Identity Center session, so the person) and the session."
  }
  assert {
    condition     = strcontains(aws_cloudwatch_event_target.assumed.input_transformer[0].input_template, "<who> took the break-glass role nexgile-break-glass") && startswith(aws_cloudwatch_event_target.assumed.input_transformer[0].input_template, "\"") && endswith(aws_cloudwatch_event_target.assumed.input_transformer[0].input_template, "\"")
    error_message = "The message is one line of text that starts with who it was."
  }
}

run "every_call_of_a_break_glass_session_is_kept_and_raises_the_alarm" {
  command = plan

  assert {
    condition     = jsondecode(aws_cloudwatch_event_rule.used.event_pattern) == { detail = { userIdentity = { sessionContext = { sessionIssuer = { arn = ["arn:aws:iam::111111111111:role/nexgile-break-glass"] } } } } }
    error_message = "Every event a break-glass session causes, however it was taken (a console switch included)."
  }
  assert {
    condition     = aws_cloudwatch_event_rule.used.state == "ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS"
    error_message = "Reads too: a session that only reads secrets is still seen."
  }
  assert {
    condition     = aws_cloudwatch_log_group.used.name == "/nexgile/staging/break-glass" && aws_cloudwatch_log_group.used.retention_in_days == 400 && aws_cloudwatch_log_group.used.kms_key_id == aws_kms_key.alert.arn
    error_message = "The calls are kept, encrypted, for longer than a year."
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.used.metric_name == "IncomingLogEvents" && aws_cloudwatch_metric_alarm.used.dimensions["LogGroupName"] == "/nexgile/staging/break-glass" &&
      aws_cloudwatch_metric_alarm.used.period == 60 && aws_cloudwatch_metric_alarm.used.evaluation_periods == 1 && aws_cloudwatch_metric_alarm.used.threshold == 0 &&
      aws_cloudwatch_metric_alarm.used.comparison_operator == "GreaterThanThreshold" && aws_cloudwatch_metric_alarm.used.treat_missing_data == "notBreaching" &&
      aws_cloudwatch_metric_alarm.used.alarm_actions == toset([aws_sns_topic.alert.arn])
    )
    error_message = "One call in a minute raises the alarm to the alert topic, well within 5 minutes."
  }
  assert {
    condition     = one(data.aws_iam_policy_document.used_logs.statement).resources == toset(["${aws_cloudwatch_log_group.used.arn}:*"]) && one(one(data.aws_iam_policy_document.used_logs.statement).condition).values == tolist([aws_cloudwatch_event_rule.used.arn])
    error_message = "Only this rule writes to the log group."
  }
}

run "the_alert_topic_is_encrypted_and_only_the_rule_and_the_alarm_publish" {
  command = plan

  assert {
    condition     = aws_sns_topic.alert.name == "nexgile-staging-break-glass" && aws_sns_topic.alert.kms_master_key_id == aws_kms_key.alert.arn && aws_kms_key.alert.enable_key_rotation
    error_message = "The topic is encrypted with its own rotated key."
  }
  assert {
    condition = (
      one([for s in data.aws_iam_policy_document.alert_key.statement : s if s.sid == "EventBridgeAndAlarmsPublish"]).actions == toset(["kms:Decrypt", "kms:GenerateDataKey*"]) &&
      one(one([for s in data.aws_iam_policy_document.alert_key.statement : s if s.sid == "EventBridgeAndAlarmsPublish"]).principals).identifiers == toset(["events.amazonaws.com", "cloudwatch.amazonaws.com"]) &&
      length(one([for s in data.aws_iam_policy_document.alert_key.statement : s if s.sid == "EventBridgeAndAlarmsPublish"]).condition) == 0
    )
    error_message = "EventBridge and CloudWatch may use the key, with no source condition (EventBridge does not send one to an encrypted topic's key)."
  }
  assert {
    condition = (
      one(one([for s in data.aws_iam_policy_document.alert_topic.statement : s if s.sid == "TheRulePublishes"]).condition).values == tolist([aws_cloudwatch_event_rule.assumed.arn]) &&
      one(one([for s in data.aws_iam_policy_document.alert_topic.statement : s if s.sid == "TheAlarmPublishes"]).condition).values == tolist(["arn:aws:cloudwatch:us-east-2:111111111111:alarm:nexgile-staging-break-glass-used"])
    )
    error_message = "Only the break-glass rule and the alarm publish to the topic."
  }
  assert {
    condition     = toset(keys(aws_sns_topic_subscription.email)) == toset(["ops@example.com", "oncall@example.com"]) && alltrue([for s in aws_sns_topic_subscription.email : s.protocol == "email"])
    error_message = "Every alert recipient gets the alert by email."
  }
  assert {
    condition     = output.break_glass_alert_id == aws_sns_topic.alert.arn
    error_message = "OPS-04's paging integration subscribes to the topic."
  }
}

run "us_east_1_events_are_forwarded_to_the_environments_region" {
  command = plan

  assert {
    condition     = toset(keys(aws_cloudwatch_event_rule.global)) == toset(["assumed", "used"]) && alltrue([for r in aws_cloudwatch_event_rule.global : r.region == "us-east-1" && r.state == "ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS"])
    error_message = "STS's global endpoint, IAM and console sign-in record in us-east-1: both rules are there too."
  }
  assert {
    condition     = aws_cloudwatch_event_rule.global["assumed"].event_pattern == aws_cloudwatch_event_rule.assumed.event_pattern && aws_cloudwatch_event_rule.global["used"].event_pattern == aws_cloudwatch_event_rule.used.event_pattern
    error_message = "us-east-1's rules match what this region's rules match."
  }
  assert {
    condition     = alltrue([for t in aws_cloudwatch_event_target.global : t.region == "us-east-1" && t.arn == "arn:aws:events:us-east-2:111111111111:event-bus/default"])
    error_message = "They forward to this region's default bus, where the alert and the log are."
  }
  assert {
    condition     = jsondecode(aws_iam_role_policy.forward[0].policy).Statement == [{ Sid = "ToThisRegionsBus", Effect = "Allow", Action = "events:PutEvents", Resource = "arn:aws:events:us-east-2:111111111111:event-bus/default" }]
    error_message = "The forwarding role only puts events on this region's bus."
  }
}

run "an_environment_in_us_east_1_needs_no_forwarding" {
  command = plan
  override_data {
    target = data.aws_region.current
    values = { region = "us-east-1" }
  }

  assert {
    condition     = length(aws_cloudwatch_event_rule.global) == 0 && length(aws_iam_role.forward) == 0
    error_message = "In us-east-1 the environment's own rules see every event."
  }
}

run "without_principals_only_the_alert_and_the_ci_access_entries_exist" {
  command = plan
  variables {
    operator_principals = []
    support_principals  = []
  }

  assert {
    condition     = length(aws_iam_role.this) == 0 && length(data.aws_iam_policy_document.operator) == 0 && length(aws_iam_role_policy_attachment.support_view) == 0 && toset(keys(aws_eks_access_entry.this)) == toset(["launch-status", "drift"])
    error_message = "Nobody named: no operator or support role, and no access entry for them."
  }
  assert {
    condition     = output.operator_role_id == "" && output.support_role_id == "" && output.break_glass_alert_id == aws_sns_topic.alert.arn
    error_message = "The break-glass alert exists whoever else has a role."
  }
}

run "another_accounts_principal_is_refused" {
  command = plan
  variables {
    operator_principals = ["arn:aws:iam::222222222222:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_NexgileOperator_*"]
  }
  expect_failures = [aws_iam_role.this["operator"]]
}

run "any_role_of_the_account_is_refused" {
  command = plan
  variables {
    support_principals = ["arn:aws:iam::111111111111:role/*"]
  }
  expect_failures = [aws_iam_role.this["support"]]
}

run "a_launch_status_role_that_is_not_ci_access_s_is_refused" {
  command = plan
  variables {
    launch_status_role_id = "arn:aws:iam::111111111111:role/nexgile-staging-deploy"
  }
  expect_failures = [aws_eks_access_entry.this["launch-status"]]
}

run "the_drift_role_reads_the_kept_objects_and_never_a_secret" {
  command = plan

  assert {
    condition     = aws_eks_access_entry.this["drift"].principal_arn == var.drift_role_id && aws_eks_access_entry.this["drift"].kubernetes_groups == toset(["nexgile:drift"]) && output.kubernetes_groups["drift"] == "nexgile:drift"
    error_message = "ci-access's drift role is in the cluster as the group nexgile:drift, and in no other group."
  }
  assert {
    condition     = length([for a in aws_eks_access_policy_association.support : a if a.principal_arn == var.drift_role_id]) == 0
    error_message = "The drift role gets no AWS access policy: the ClusterRole below is all it may do."
  }
  assert {
    condition     = alltrue([for r in kubernetes_cluster_role_v1.drift.rule : toset(r.verbs) == toset(["get", "list", "watch"])])
    error_message = "The drift group only reads."
  }
  assert {
    condition     = !anytrue([for r in kubernetes_cluster_role_v1.drift.rule : contains(r.resources, "secrets") || contains(r.resources, "*") || contains(r.api_groups, "*")])
    error_message = "The drift group never reads a Secret, and names each kind (no wildcard)."
  }
  assert {
    condition     = kubernetes_cluster_role_binding_v1.drift.role_ref[0].name == "nexgile-drift-reader" && kubernetes_cluster_role_binding_v1.drift.subject[0].kind == "Group" && kubernetes_cluster_role_binding_v1.drift.subject[0].name == "nexgile:drift" && length(kubernetes_cluster_role_binding_v1.drift.subject) == 1
    error_message = "The ClusterRole is bound to the drift group alone."
  }
}

run "a_drift_role_that_is_not_ci_access_s_is_refused" {
  command = plan
  variables {
    drift_role_id = "arn:aws:iam::111111111111:role/nexgile-staging-deploy"
  }
  expect_failures = [aws_eks_access_entry.this["drift"]]
}

run "another_environments_drift_role_is_refused" {
  command = plan
  variables {
    drift_role_id = "arn:aws:iam::111111111111:role/nexgile-production-drift"
  }
  expect_failures = [aws_eks_access_entry.this["drift"]]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
