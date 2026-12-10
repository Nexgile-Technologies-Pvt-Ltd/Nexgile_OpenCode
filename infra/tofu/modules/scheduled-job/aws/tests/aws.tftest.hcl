# Tests of the AWS scheduled-job folder (OPS-06 step 3) on a mocked aws
# provider: no account. The default variables are the daily dump job in
# production.

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "222222222222"
    }
  }
  mock_data "aws_subnet" {
    defaults = {
      vpc_id     = "vpc-0123456789abcdef0"
      cidr_block = "10.20.32.0/20"
    }
  }
  mock_data "aws_secretsmanager_secret" {
    defaults = {
      kms_key_id = "arn:aws:kms:us-east-2:222222222222:key/22222222-2222-2222-2222-222222222222"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
  mock_resource "aws_ecs_cluster" {
    defaults = {
      arn = "arn:aws:ecs:us-east-2:222222222222:cluster/nexgile-production-backup-dump"
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:us-east-2:222222222222:log-group:/nexgile/production/backup-dump"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::222222222222:role/nexgile-production-backup-dump"
    }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = {
      arn                  = "arn:aws:ecs:us-east-2:222222222222:task-definition/nexgile-production-backup-dump:1"
      arn_without_revision = "arn:aws:ecs:us-east-2:222222222222:task-definition/nexgile-production-backup-dump"
    }
  }
}

variables {
  env      = "production"
  name     = "backup-dump"
  image    = "222222222222.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-backup@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  command  = ["bun", "/app/dump-job.js"]
  schedule = "0 2 * * *"
  env_vars = {
    NEXGILE_ENV     = "production"
    BACKUP_BUCKET   = "nexgile-production-backups"
    BACKUP_WORK_DIR = "/scratch"
  }
  secret_refs = {
    DATABASE_BACKUP_URL = "arn:aws:secretsmanager:us-east-2:222222222222:secret:nexgile/production/DATABASE_BACKUP_URL-AbCdEf"
  }
  subnet_ids = ["subnet-0aaaaaaaaaaaaaaaa", "subnet-0bbbbbbbbbbbbbbbb"]
  permissions = [{
    sid       = "WriteDumps"
    actions   = ["s3:PutObject", "s3:AbortMultipartUpload"]
    resources = ["arn:aws:s3:::nexgile-production-backups/dumps/*"]
  }]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_daily_dump_job" {
  command = plan

  assert {
    condition     = aws_scheduler_schedule.this[0].schedule_expression == "cron(0 2 * * ? *)" && aws_scheduler_schedule.this[0].schedule_expression_timezone == "UTC"
    error_message = "0 2 * * * runs at 02:00 UTC every day: cron(0 2 * * ? *) on EventBridge."
  }
  assert {
    condition = (
      one(one(aws_scheduler_schedule.this[0].target).ecs_parameters).launch_type == "FARGATE" &&
      one(one(one(aws_scheduler_schedule.this[0].target).ecs_parameters).network_configuration).assign_public_ip == false &&
      one(one(aws_scheduler_schedule.this[0].target).retry_policy).maximum_retry_attempts == 2
    )
    error_message = "The schedule starts one Fargate task in the private subnets without a public address, and retries a failed start."
  }
  assert {
    condition     = aws_ecs_task_definition.this.cpu == "1024" && aws_ecs_task_definition.this.memory == "2048" && one(aws_ecs_task_definition.this.ephemeral_storage).size_in_gib == 50
    error_message = "The defaults are 1 vCPU, 2 GB and 50 GB of scratch."
  }
  assert {
    condition = (
      jsondecode(aws_ecs_task_definition.this.container_definitions)[0].readonlyRootFilesystem == true &&
      jsondecode(aws_ecs_task_definition.this.container_definitions)[0].linuxParameters.capabilities.drop == ["ALL"] &&
      jsondecode(aws_ecs_task_definition.this.container_definitions)[0].command == ["timeout", "--kill-after=60s", "180m", "bun", "/app/dump-job.js"]
    )
    error_message = "The container's root is read-only, it drops every capability, and it stops after timeout_minutes."
  }
  assert {
    condition = (
      jsondecode(aws_ecs_task_definition.this.container_definitions)[0].secrets == [{ name = "DATABASE_BACKUP_URL", valueFrom = "arn:aws:secretsmanager:us-east-2:222222222222:secret:nexgile/production/DATABASE_BACKUP_URL-AbCdEf" }] &&
      !strcontains(aws_ecs_task_definition.this.container_definitions, "postgres://")
    )
    error_message = "A secret reaches the container from Secrets Manager, never in the task definition."
  }
  assert {
    condition     = length(aws_security_group.this.ingress) == 0 && length(aws_vpc_security_group_egress_rule.database) == 2 && aws_vpc_security_group_egress_rule.https.from_port == 443
    error_message = "The job takes no connection; it reaches PostgreSQL in each private subnet and HTTPS."
  }
  assert {
    condition     = output.job_id == "nexgile-production-backup-dump" && output.log_id == "/nexgile/production/backup-dump" && aws_cloudwatch_log_group.this.retention_in_days == 90
    error_message = "The job's log is kept 90 days."
  }
  assert {
    condition     = length(aws_iam_role_policy.task) == 1 && output.identity == aws_iam_role.task.arn
    error_message = "The container's identity has var.permissions and nothing else."
  }
  assert {
    condition = (
      length(output.starter_permissions) == 4 &&
      output.starter_permissions[0].actions == ["ecs:RunTask"] &&
      output.starter_permissions[0].resources == ["arn:aws:ecs:us-east-2:222222222222:task-definition/nexgile-production-backup-dump:*"] &&
      output.starter_permissions[0].sid == "RunBackupDump"
    )
    error_message = "starter_permissions lets a role run this job's task definition in its cluster, and nothing else."
  }
}

run "a_job_started_only_by_hand" {
  command = plan
  variables {
    env      = "staging"
    name     = "dr-drill"
    schedule = null
  }
  assert {
    condition     = length(aws_scheduler_schedule.this) == 0 && length(aws_iam_role.scheduler) == 0
    error_message = "A job without a schedule has no schedule and no scheduler role."
  }
}

run "an_hourly_job" {
  command = plan
  variables {
    env      = "dr"
    name     = "drill-cleanup"
    schedule = "15 * * * *"
  }
  assert {
    condition     = aws_scheduler_schedule.this[0].schedule_expression == "cron(15 * * * ? *)"
    error_message = "15 * * * * runs at a quarter past every hour."
  }
}

run "a_weekly_job" {
  command = plan
  variables {
    schedule = "0 4 * * MON"
  }
  assert {
    condition     = aws_scheduler_schedule.this[0].schedule_expression == "cron(0 4 ? * MON *)"
    error_message = "A day of the week puts ? in the day of the month."
  }
}

run "no_permissions_no_policy" {
  command = plan
  variables {
    permissions = []
  }
  assert {
    condition     = length(aws_iam_role_policy.task) == 0
    error_message = "A job without permissions has no task policy."
  }
}

run "refuses_a_numbered_weekday" {
  command = plan
  variables {
    schedule = "0 4 * * 1"
  }
  expect_failures = [aws_scheduler_schedule.this]
}

run "refuses_both_days" {
  command = plan
  variables {
    schedule = "0 4 1 * MON"
  }
  expect_failures = [aws_scheduler_schedule.this]
}

run "refuses_an_image_outside_ecr" {
  command = plan
  variables {
    image = "docker.io/library/postgres@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }
  expect_failures = [aws_ecs_task_definition.this]
}

run "refuses_a_secret_outside_secrets_manager" {
  command = plan
  variables {
    secret_refs = {
      DATABASE_BACKUP_URL = "arn:aws:ssm:us-east-2:222222222222:parameter/x"
    }
  }
  expect_failures = [aws_ecs_task_definition.this]
}

run "refuses_a_size_fargate_does_not_have" {
  command = plan
  variables {
    cpu       = 4
    memory_mb = 2048
  }
  expect_failures = [aws_ecs_task_definition.this]
}

run "first_apply_with_unknown_ids" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
