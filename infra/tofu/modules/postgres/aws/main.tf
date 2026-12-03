# AWS implementation of the postgres module (OPS-02 M2): RDS for PostgreSQL 16 in
# the private subnets, reachable only from the security groups in allowed_from,
# TLS forced, encrypted with the data key, point-in-time recovery on, Multi-AZ
# when ha is set. RDS keeps the admin password in Secrets Manager (encrypted with
# the same key), so no password is an input or reaches state; admin_secret_ref is
# that secret's ARN, used only by infra/db/bootstrap-roles.sql.

data "aws_region" "current" {}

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

  # Point-in-time recovery: automated backups with transaction logs. OPS-06 owns
  # retention and the copies in the backup region.
  backup_retention_period  = var.env == "production" ? 35 : 14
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

locals {
  outputs = {
    endpoint         = aws_db_instance.this.address
    port             = aws_db_instance.this.port
    admin_secret_ref = aws_db_instance.this.master_user_secret[0].secret_arn
    # The regional RDS trust store: clients verify the server with it (sslmode=verify-full).
    ca_bundle = "https://truststore.pki.rds.amazonaws.com/${data.aws_region.current.region}/${data.aws_region.current.region}-bundle.pem"
  }
}
