# AWS implementation of the scheduled-job module (OPS-06 step 3): an ECS
# Fargate task in the environment's private subnets, started by EventBridge
# Scheduler at var.schedule (UTC) or only by hand (a drill's workflow, through
# the starter_permissions a role is given). Fargate gives each run a host of
# its own, so the job never shares one with platform-api or a runner. It has
# no ingress; it reaches PostgreSQL in the private subnets and HTTPS (S3, the
# OTLP collector, ECR) through the NAT. Its settings come from Secrets Manager
# by the execution role, never in the task definition, and the root file
# system is read-only: it writes only to /scratch and /tmp.

data "aws_region" "current" {}
data "aws_partition" "current" {}
data "aws_caller_identity" "current" {}

# By position: on an environment's first apply the subnets do not exist yet.
data "aws_subnet" "private" {
  for_each = { for i, id in var.subnet_ids : tostring(i) => id }
  id       = each.value
}

data "aws_secretsmanager_secret" "refs" {
  for_each = var.secret_refs
  # An entry that is not a Secrets Manager ARN reads a placeholder, so the
  # task definition's precondition fails the plan with the reason.
  arn = can(regex("^arn:aws[a-z-]*:secretsmanager:", each.value)) ? each.value : "arn:aws:secretsmanager:us-east-1:000000000000:secret:refused"
}

locals {
  region     = data.aws_region.current.region
  partition  = data.aws_partition.current.partition
  account_id = data.aws_caller_identity.current.account_id

  vpc_id = data.aws_subnet.private["0"].vpc_id

  # <account>.dkr.ecr.<region>.amazonaws.com/<repository>@sha256:<digest>
  image_parts    = try(regex("^([0-9]{12})\\.dkr\\.ecr\\.([a-z0-9-]+)\\.amazonaws\\.com(?:\\.cn)?/([^@]+)@sha256:", var.image), null)
  repository_arn = local.image_parts == null ? null : "arn:${local.partition}:ecr:${local.image_parts[1]}:${local.image_parts[0]}:repository/${local.image_parts[2]}"
  secret_keys    = distinct([for k, d in data.aws_secretsmanager_secret.refs : d.kms_key_id if d.kms_key_id != null && d.kms_key_id != ""])

  log_group = "/nexgile/${var.env}/${var.name}"

  # The container is stopped after timeout_minutes (ECS itself has no limit
  # on a task's run): coreutils' timeout, which every Debian-based image has,
  # sends SIGTERM and SIGKILL a minute later.
  command = concat(["timeout", "--kill-after=60s", "${var.timeout_minutes}m"], var.command)

  # EventBridge's cron has six fields, and day-of-month or day-of-week must be
  # ?: 0 2 * * * becomes cron(0 2 * * ? *).
  aws_schedule = local.cron == null ? null : format(
    "cron(%s %s %s %s %s *)",
    local.cron[0], local.cron[1],
    local.cron[4] == "*" ? local.cron[2] : "?",
    local.cron[3],
    local.cron[4] == "*" ? "?" : local.cron[4],
  )

  family_arn = "arn:${local.partition}:ecs:${local.region}:${local.account_id}:task-definition/${local.identifier}:*"

  # What a role needs to start a run by hand, watch it and read its log: the
  # drill's workflow role (ci-access) is given exactly these.
  starter_permissions = [
    {
      sid       = "Run${replace(title(replace(var.name, "-", " ")), " ", "")}"
      effect    = "Allow"
      actions   = ["ecs:RunTask"]
      resources = [local.family_arn]
      conditions = [{
        test     = "ArnEquals"
        variable = "ecs:cluster"
        values   = [aws_ecs_cluster.this.arn]
      }]
    },
    {
      sid       = "Watch${replace(title(replace(var.name, "-", " ")), " ", "")}"
      effect    = "Allow"
      actions   = ["ecs:DescribeTasks", "ecs:StopTask"]
      resources = ["arn:${local.partition}:ecs:${local.region}:${local.account_id}:task/${aws_ecs_cluster.this.name}/*"]
      conditions = [{
        test     = "ArnEquals"
        variable = "ecs:cluster"
        values   = [aws_ecs_cluster.this.arn]
      }]
    },
    {
      sid       = "Pass${replace(title(replace(var.name, "-", " ")), " ", "")}Roles"
      effect    = "Allow"
      actions   = ["iam:PassRole"]
      resources = [aws_iam_role.task.arn, aws_iam_role.execution.arn]
      conditions = [{
        test     = "StringEquals"
        variable = "iam:PassedToService"
        values   = ["ecs-tasks.amazonaws.com"]
      }]
    },
    {
      sid        = "Read${replace(title(replace(var.name, "-", " ")), " ", "")}Log"
      effect     = "Allow"
      actions    = ["logs:GetLogEvents", "logs:FilterLogEvents"]
      resources  = ["${aws_cloudwatch_log_group.this.arn}:*"]
      conditions = []
    },
  ]
}

# ── Where it runs ───────────────────────────────────────────────────────────

resource "aws_ecs_cluster" "this" {
  name = local.identifier
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
  tags = local.tags
}

resource "aws_cloudwatch_log_group" "this" {
  name              = local.log_group
  retention_in_days = var.log_days
  tags              = local.tags
}

resource "aws_security_group" "this" {
  name        = local.identifier
  description = "${local.identifier}: no ingress; PostgreSQL in the private subnets and HTTPS out"
  vpc_id      = local.vpc_id
  tags        = merge(local.tags, { Name = local.identifier })
}

# By position, like the subnets: their ranges are unknown on a first apply.
resource "aws_vpc_security_group_egress_rule" "database" {
  for_each          = { for i in range(length(var.subnet_ids)) : tostring(i) => i }
  security_group_id = aws_security_group.this.id
  description       = "PostgreSQL in the private subnets"
  ip_protocol       = "tcp"
  from_port         = 5432
  to_port           = 5432
  cidr_ipv4         = data.aws_subnet.private[each.key].cidr_block
  tags              = local.tags
}

# S3 (the backup account's bucket), the OTLP collector, ECR and Secrets
# Manager, all over TLS through the NAT.
# Reason: Fargate pulls the image from ECR, reads the job's secrets from Secrets
# Manager and writes its log through the task's own interface, the dump goes to
# the backup account's bucket in the backup region, and the job reports to the
# collector's https:// endpoint, all through the NAT (the network has no VPC
# endpoints, and none would reach another region's bucket). TCP 443 only.
# Owner: dev18. Exception row: 3.
#trivy:ignore:AWS-0104:exp:2027-03-09
resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.this.id
  description       = "HTTPS: S3, ECR, Secrets Manager, the OTLP collector"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
  tags              = local.tags
}

# ── Identities ──────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "ecs_tasks_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = ["arn:${local.partition}:ecs:${local.region}:${local.account_id}:*"]
    }
  }
}

# What ECS itself does for the task: pull the image, write the log, read the
# task's secrets. The container never gets these permissions.
resource "aws_iam_role" "execution" {
  name               = "${local.identifier}-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
  tags               = local.tags
}

data "aws_iam_policy_document" "execution" {
  statement {
    sid       = "EcrToken"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid       = "PullItsImage"
    actions   = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"]
    resources = [coalesce(local.repository_arn, "arn:${local.partition}:ecr:${local.region}:${local.account_id}:repository/refused")]
  }
  statement {
    sid       = "WriteItsLog"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }
  dynamic "statement" {
    for_each = length(var.secret_refs) > 0 ? [1] : []
    content {
      sid       = "ReadItsSecrets"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = distinct(values(var.secret_refs))
    }
  }
  dynamic "statement" {
    for_each = length(local.secret_keys) > 0 ? [1] : []
    content {
      sid       = "DecryptItsSecrets"
      actions   = ["kms:Decrypt"]
      resources = local.secret_keys
      condition {
        test     = "StringEquals"
        variable = "kms:ViaService"
        values   = ["secretsmanager.${local.region}.amazonaws.com"]
      }
    }
  }
}

resource "aws_iam_role_policy" "execution" {
  name   = "${local.identifier}-exec"
  role   = aws_iam_role.execution.name
  policy = data.aws_iam_policy_document.execution.json
}

# The container's own identity: var.permissions and nothing else.
resource "aws_iam_role" "task" {
  name               = local.identifier
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
  tags               = local.tags
}

data "aws_iam_policy_document" "task" {
  count = length(var.permissions) > 0 ? 1 : 0
  dynamic "statement" {
    for_each = var.permissions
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

resource "aws_iam_role_policy" "task" {
  count  = length(var.permissions) > 0 ? 1 : 0
  name   = local.identifier
  role   = aws_iam_role.task.name
  policy = data.aws_iam_policy_document.task[0].json
}

# ── The task ────────────────────────────────────────────────────────────────

resource "aws_ecs_task_definition" "this" {
  family                   = local.identifier
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = tostring(var.cpu * 1024)
  memory                   = tostring(var.memory_mb)
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  ephemeral_storage {
    size_in_gib = var.scratch_gb
  }

  # Both live on the task's ephemeral storage and go when the task stops.
  volume {
    name = "scratch"
  }
  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name                   = var.name
    image                  = var.image
    command                = local.command
    essential              = true
    readonlyRootFilesystem = true
    stopTimeout            = 60
    linuxParameters = {
      initProcessEnabled = true
      capabilities       = { drop = ["ALL"] }
    }
    mountPoints = [
      { sourceVolume = "scratch", containerPath = "/scratch", readOnly = false },
      { sourceVolume = "tmp", containerPath = "/tmp", readOnly = false },
    ]
    environment = [for k in sort(keys(var.env_vars)) : { name = k, value = var.env_vars[k] }]
    secrets     = [for k in sort(keys(var.secret_refs)) : { name = k, valueFrom = var.secret_refs[k] }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.this.name
        awslogs-region        = local.region
        awslogs-stream-prefix = var.name
      }
    }
  }])

  tags = local.tags

  lifecycle {
    precondition {
      condition     = local.repository_arn != null
      error_message = "image must be in an ECR repository (<account>.dkr.ecr.<region>.amazonaws.com/<repository>@sha256:<digest>): the registry module's."
    }
    precondition {
      condition     = alltrue([for k, v in var.secret_refs : can(regex("^arn:aws[a-z-]*:secretsmanager:", v))])
      error_message = "Every secret_refs entry must be a Secrets Manager ARN (the secrets module's secret_refs)."
    }
    precondition {
      # Fargate's sizes: memory from 2x to 8x the vCPUs in GB, and at least 512 MB at 0.25 vCPU.
      condition     = var.memory_mb >= max(512, var.cpu * 2048) && var.memory_mb <= max(2048, var.cpu * 8192)
      error_message = "Fargate takes ${var.cpu} vCPU with ${max(512, var.cpu * 2048)} to ${max(2048, var.cpu * 8192)} MB of memory."
    }
  }
}

# ── When it runs ────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "scheduler_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  count              = var.schedule == null ? 0 : 1
  name               = "${local.identifier}-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_trust.json
  tags               = local.tags
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    sid       = "RunTheJob"
    actions   = ["ecs:RunTask"]
    resources = [local.family_arn]
    condition {
      test     = "ArnEquals"
      variable = "ecs:cluster"
      values   = [aws_ecs_cluster.this.arn]
    }
  }
  statement {
    sid       = "PassItsRoles"
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.task.arn, aws_iam_role.execution.arn]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }
  statement {
    sid       = "TagTheRun"
    actions   = ["ecs:TagResource"]
    resources = ["arn:${local.partition}:ecs:${local.region}:${local.account_id}:task/${aws_ecs_cluster.this.name}/*"]
    condition {
      test     = "StringEquals"
      variable = "ecs:CreateAction"
      values   = ["RunTask"]
    }
  }
}

resource "aws_iam_role_policy" "scheduler" {
  count  = var.schedule == null ? 0 : 1
  name   = "${local.identifier}-scheduler"
  role   = aws_iam_role.scheduler[0].name
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_scheduler_schedule" "this" {
  count                        = var.schedule == null ? 0 : 1
  name                         = local.identifier
  description                  = "${local.identifier} at ${var.schedule} UTC"
  schedule_expression          = local.aws_schedule
  schedule_expression_timezone = "UTC"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_ecs_cluster.this.arn
    role_arn = aws_iam_role.scheduler[0].arn

    ecs_parameters {
      task_definition_arn     = aws_ecs_task_definition.this.arn_without_revision
      launch_type             = "FARGATE"
      platform_version        = "LATEST"
      task_count              = 1
      enable_ecs_managed_tags = true
      propagate_tags          = "TASK_DEFINITION"

      network_configuration {
        subnets          = var.subnet_ids
        security_groups  = [aws_security_group.this.id]
        assign_public_ip = false
      }
    }

    # A start that fails (no capacity, a throttled API) is tried twice more
    # within the hour; a run that fails is the job's own alert (backups.yaml).
    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }

  lifecycle {
    precondition {
      # EventBridge numbers days of the week 1 to 7 from Sunday, cron 0 to 6:
      # names (MON-FRI) mean the same in both.
      condition     = local.cron[4] == "*" || can(regex("^[A-Z,-]+$", local.cron[4]))
      error_message = "On AWS a schedule's day of the week must be * or names such as MON-FRI, never numbers."
    }
    precondition {
      condition     = local.cron[2] == "*" || local.cron[4] == "*"
      error_message = "On AWS a schedule cannot set both a day of the month and a day of the week."
    }
  }
}

locals {
  outputs = {
    job_id              = aws_ecs_task_definition.this.family
    job_cluster_id      = aws_ecs_cluster.this.arn
    identity            = aws_iam_role.task.arn
    secret_reader       = aws_iam_role.execution.arn
    network_identity    = aws_security_group.this.id
    starter_permissions = local.starter_permissions
    log_id              = aws_cloudwatch_log_group.this.name
  }
}
