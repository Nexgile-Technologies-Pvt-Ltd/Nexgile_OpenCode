# AWS implementation of the postgres module (OPS-02 M2): RDS for PostgreSQL 16 in
# the private subnets, reachable only from the security groups in allowed_from,
# TLS forced, encrypted with the data key, point-in-time recovery on, Multi-AZ
# when ha is set. RDS keeps the admin password in Secrets Manager (encrypted with
# the same key), so no password is an input or reaches state; admin_secret_ref is
# that secret's ARN, used only by infra/db/bootstrap-roles.sql.

data "aws_region" "current" {}

data "aws_partition" "current" {}

data "aws_subnet" "first" {
  id = var.subnet_ids[0]
}

resource "aws_db_subnet_group" "this" {
  name       = local.identifier
  subnet_ids = var.subnet_ids
  tags       = merge(local.tags, { Name = local.identifier })
}

resource "aws_security_group" "this" {
  name        = local.identifier
  description = "PostgreSQL for nexgile ${var.env}: only from the api-service identity"
  vpc_id      = data.aws_subnet.first.vpc_id
  tags        = merge(local.tags, { Name = local.identifier })

  lifecycle {
    precondition {
      condition     = alltrue([for a in var.allowed_from : startswith(a, "sg-")])
      error_message = "On AWS, allowed_from lists security group ids (sg-...): the database admits identities, never address ranges."
    }
  }
}

# Keyed by position: on an environment's first apply the groups do not exist
# yet, and the plan must still know how many rules there are.
resource "aws_vpc_security_group_ingress_rule" "from_allowed" {
  for_each                     = { for i, g in var.allowed_from : tostring(i) => g }
  security_group_id            = aws_security_group.this.id
  description                  = "PostgreSQL from an allowed_from group"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = each.value
  tags                         = local.tags
}

resource "aws_db_parameter_group" "this" {
  name        = "${local.identifier}-16"
  family      = "postgres16"
  description = "nexgile ${var.env}: TLS only, SCRAM passwords, connection logging"
  tags        = local.tags

  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name  = "password_encryption"
    value = "scram-sha-256"
  }
  parameter {
    name  = "log_connections"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
}

resource "aws_db_instance" "this" {
  identifier     = local.identifier
  engine         = "postgres"
  engine_version = var.engine_version
  instance_class = var.instance_size
  db_name        = "nexgile"
  username       = "nexgile_admin"

  manage_master_user_password   = true
  master_user_secret_kms_key_id = var.kms_key_id

  allocated_storage     = var.storage_gb
  max_allocated_storage = var.max_storage_gb
  storage_type          = "gp3"
  storage_encrypted     = true
  kms_key_id            = var.kms_key_id

  multi_az               = var.ha
  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [aws_security_group.this.id]
  publicly_accessible    = local.publicly_accessible
  parameter_group_name   = aws_db_parameter_group.this.name
  ca_cert_identifier     = "rds-ca-rsa2048-g1"

  # Point-in-time recovery: automated backups with transaction logs, kept
  # pitr_retention_days (OPS-06: 14). The daily snapshots kept 35 days and the
  # copies in the backup region are below.
  backup_retention_period  = var.pitr_retention_days
  backup_window            = "06:00-06:30"
  maintenance_window       = "sun:07:00-sun:08:00"
  copy_tags_to_snapshot    = true
  delete_automated_backups = local.conformance

  deletion_protection = var.deletion_protection
  # A conformance run (OPS-17) leaves nothing behind it.
  skip_final_snapshot       = local.conformance
  final_snapshot_identifier = local.conformance ? null : "${local.identifier}-final"

  auto_minor_version_upgrade            = true
  iam_database_authentication_enabled   = true
  performance_insights_enabled          = true
  performance_insights_kms_key_id       = var.kms_key_id
  performance_insights_retention_period = 7
  enabled_cloudwatch_logs_exports       = ["postgresql", "upgrade"]

  tags = merge(local.tags, { Name = local.identifier })
}

# OPS-06 step 3 (docs/cloud/backups.md). Copies in the backup region: RDS
# replicates the automated backups and transaction logs there as they are made,
# so a restore to a point in time works in that region too (the region-loss RPO
# of 1 h). They are encrypted with a key of this module in that region, since a
# key never leaves its region.
resource "aws_kms_key" "backup_copies" {
  count                   = var.backup_region == null ? 0 : 1
  region                  = var.backup_region
  description             = "nexgile ${var.env}: the database's backup copies in ${coalesce(var.backup_region, "-")} (OPS-06)"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = merge(local.tags, { Name = "${local.identifier}-backup-copies" })

  lifecycle {
    precondition {
      condition     = var.backup_region != data.aws_region.current.region
      error_message = "backup_region must be another region than the database's: a copy in the same region does not survive losing it."
    }
  }
}

resource "aws_kms_alias" "backup_copies" {
  count         = var.backup_region == null ? 0 : 1
  region        = var.backup_region
  name          = "alias/${local.identifier}-backup-copies"
  target_key_id = aws_kms_key.backup_copies[0].key_id
}

resource "aws_db_instance_automated_backups_replication" "this" {
  count                  = var.backup_region == null ? 0 : 1
  region                 = var.backup_region
  source_db_instance_arn = aws_db_instance.this.arn
  kms_key_id             = aws_kms_key.backup_copies[0].arn
  retention_period       = var.pitr_retention_days
}

# Daily snapshots kept snapshot_retention_days (35), by AWS Backup at 03:00 UTC
# (after the 02:00 dump, before RDS's own 06:00 window), each copied to a vault
# in the backup region and kept as long there. Both vaults are locked in
# governance mode: a recovery point lives at least 7 and at most 35 days.
# snapshot_retention_days = 0 (staging without backups, Aryan 2026-12-16)
# makes none of this: no vault, plan or role.
locals {
  snapshots = var.snapshot_retention_days > 0
}

resource "aws_backup_vault" "this" {
  count         = local.snapshots ? 1 : 0
  name          = local.identifier
  kms_key_arn   = var.kms_key_id
  force_destroy = local.conformance
  tags          = local.tags
}

resource "aws_backup_vault" "copies" {
  count         = local.snapshots && var.backup_region != null ? 1 : 0
  region        = var.backup_region
  name          = "${local.identifier}-copies"
  kms_key_arn   = aws_kms_key.backup_copies[0].arn
  force_destroy = local.conformance
  tags          = local.tags
}

resource "aws_backup_vault_lock_configuration" "this" {
  count              = local.snapshots && !local.conformance ? 1 : 0
  backup_vault_name  = aws_backup_vault.this[0].name
  min_retention_days = 7
  max_retention_days = 35
}

resource "aws_backup_vault_lock_configuration" "copies" {
  count              = local.snapshots && !local.conformance && var.backup_region != null ? 1 : 0
  region             = var.backup_region
  backup_vault_name  = aws_backup_vault.copies[0].name
  min_retention_days = 7
  max_retention_days = 35
}

# The vault, role, plan and selection had no count before snapshots could be
# turned off.
moved {
  from = aws_backup_vault.this
  to   = aws_backup_vault.this[0]
}

moved {
  from = aws_iam_role.backup
  to   = aws_iam_role.backup[0]
}

moved {
  from = aws_iam_role_policy_attachment.backup
  to   = aws_iam_role_policy_attachment.backup[0]
}

moved {
  from = aws_backup_plan.this
  to   = aws_backup_plan.this[0]
}

moved {
  from = aws_backup_selection.this
  to   = aws_backup_selection.this[0]
}

resource "aws_iam_role" "backup" {
  count = local.snapshots ? 1 : 0
  name  = "${local.identifier}-backup"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "backup.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "backup" {
  count      = local.snapshots ? 1 : 0
  role       = aws_iam_role.backup[0].name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup"
}

resource "aws_backup_plan" "this" {
  count = local.snapshots ? 1 : 0
  name  = local.identifier

  rule {
    rule_name           = "daily"
    target_vault_name   = aws_backup_vault.this[0].name
    schedule            = "cron(0 3 * * ? *)"
    start_window        = 60
    completion_window   = 180
    recovery_point_tags = local.tags

    lifecycle {
      delete_after = var.snapshot_retention_days
    }

    dynamic "copy_action" {
      for_each = var.backup_region == null ? [] : [aws_backup_vault.copies[0].arn]
      content {
        destination_vault_arn = copy_action.value
        lifecycle {
          delete_after = var.snapshot_retention_days
        }
      }
    }
  }

  tags = local.tags
}

resource "aws_backup_selection" "this" {
  count        = local.snapshots ? 1 : 0
  name         = local.identifier
  plan_id      = aws_backup_plan.this[0].id
  iam_role_arn = aws_iam_role.backup[0].arn
  resources    = [aws_db_instance.this.arn]
}

locals {
  outputs = {
    endpoint         = aws_db_instance.this.address
    port             = aws_db_instance.this.port
    admin_secret_ref = aws_db_instance.this.master_user_secret[0].secret_arn
    # The regional RDS trust store: clients verify the server with it (sslmode=verify-full).
    ca_bundle = "https://truststore.pki.rds.amazonaws.com/${data.aws_region.current.region}/${data.aws_region.current.region}-bundle.pem"
  }
}
