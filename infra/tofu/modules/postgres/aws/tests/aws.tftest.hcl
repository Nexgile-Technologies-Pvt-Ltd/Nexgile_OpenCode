# Tests of the AWS postgres folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_db_instance" {
    defaults = {
      address = "nexgile-staging-postgres.abc123.us-east-2.rds.amazonaws.com"
      arn     = "arn:aws:rds:us-east-2:111111111111:db:nexgile-staging-postgres"
      port    = 5432
      master_user_secret = [{
        secret_arn    = "arn:aws:secretsmanager:us-east-2:111111111111:secret:rds!db-0000-AbCdEf"
        kms_key_id    = "arn:aws:kms:us-east-2:111111111111:key/data"
        secret_status = "active"
      }]
    }
  }
  mock_data "aws_subnet" {
    defaults = {
      vpc_id = "vpc-0123456789abcdef0"
    }
  }
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:us-west-2:111111111111:key/backup-copies"
      key_id = "backup-copies"
    }
  }
  mock_resource "aws_backup_vault" {
    defaults = {
      arn = "arn:aws:backup:us-west-2:111111111111:backup-vault:nexgile-staging-postgres-copies"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-postgres-backup"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
}

variables {
  env           = "staging"
  instance_size = "db.m7g.large"
  storage_gb    = 50
  kms_key_id    = "arn:aws:kms:us-east-2:111111111111:key/data"
  subnet_ids    = ["subnet-aaaa", "subnet-bbbb"]
  allowed_from  = ["sg-0aaaaaaaaaaaaaaaa"]
  backup_region = "us-west-2"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "staging_is_private_encrypted_and_recoverable" {
  command = plan

  assert {
    condition     = aws_db_instance.this.engine == "postgres" && aws_db_instance.this.engine_version == "16"
    error_message = "PostgreSQL 16."
  }
  assert {
    condition     = !aws_db_instance.this.publicly_accessible && aws_db_instance.this.storage_encrypted && aws_db_instance.this.kms_key_id == var.kms_key_id
    error_message = "No public address; storage encrypted with the data key."
  }
  assert {
    condition     = aws_db_instance.this.manage_master_user_password && aws_db_instance.this.master_user_secret_kms_key_id == var.kms_key_id
    error_message = "RDS keeps the admin password in Secrets Manager; no password is an input."
  }
  assert {
    condition     = aws_db_instance.this.backup_retention_period == 14 && aws_db_instance.this.deletion_protection && !aws_db_instance.this.skip_final_snapshot
    error_message = "Point-in-time recovery, deletion protection and a final snapshot."
  }
  assert {
    condition     = !aws_db_instance.this.multi_az
    error_message = "Staging runs one zone unless ha is set."
  }
  assert {
    condition     = anytrue([for p in aws_db_parameter_group.this.parameter : p.name == "rds.force_ssl" && p.value == "1"])
    error_message = "The database refuses connections without TLS."
  }
}

run "only_the_allowed_security_groups_reach_5432" {
  command = plan

  assert {
    condition     = length(aws_vpc_security_group_ingress_rule.from_allowed) == 1 && aws_vpc_security_group_ingress_rule.from_allowed["0"].referenced_security_group_id == "sg-0aaaaaaaaaaaaaaaa"
    error_message = "One ingress rule per allowed security group."
  }
  assert {
    condition     = alltrue([for r in aws_vpc_security_group_ingress_rule.from_allowed : r.from_port == 5432 && r.to_port == 5432 && r.cidr_ipv4 == null])
    error_message = "Only port 5432, never an address range."
  }
}

run "an_address_range_is_refused" {
  command = plan
  variables {
    allowed_from = ["10.20.0.0/16"]
  }
  expect_failures = [aws_security_group.this]
}

run "production_has_a_standby_and_the_same_retention" {
  command = plan
  variables {
    env            = "production"
    ha             = true
    storage_gb     = 100
    max_storage_gb = 500
  }
  assert {
    condition     = aws_db_instance.this.multi_az && aws_db_instance.this.backup_retention_period == 14 && aws_db_instance.this.max_allocated_storage == 500
    error_message = "Production: Multi-AZ, 14 days of point-in-time recovery (OPS-06; daily snapshots keep 35), storage autoscaling."
  }
}

# OPS-06 step 3 (docs/cloud/backups.md)
run "backups_are_copied_to_the_backup_region_and_kept_35_days" {
  command = plan

  assert {
    condition     = aws_db_instance_automated_backups_replication.this[0].region == "us-west-2" && aws_db_instance_automated_backups_replication.this[0].retention_period == 14
    error_message = "The automated backups and transaction logs are replicated to the backup region for the 14 days of point-in-time recovery."
  }
  assert {
    condition     = aws_kms_key.backup_copies[0].region == "us-west-2" && aws_kms_key.backup_copies[0].enable_key_rotation && aws_kms_key.backup_copies[0].deletion_window_in_days == 30
    error_message = "The copies are encrypted with a rotated key in the backup region, deleted only after 30 days."
  }
  assert {
    condition     = one(aws_backup_plan.this[0].rule).schedule == "cron(0 3 * * ? *)" && one(one(aws_backup_plan.this[0].rule).lifecycle).delete_after == 35
    error_message = "A daily snapshot at 03:00 UTC, kept 35 days."
  }
  assert {
    condition     = length(one(aws_backup_plan.this[0].rule).copy_action) == 1 && one(one(one(aws_backup_plan.this[0].rule).copy_action).lifecycle).delete_after == 35 && aws_backup_vault.copies[0].region == "us-west-2"
    error_message = "Each daily snapshot is copied to the backup region's vault and kept 35 days there."
  }
  assert {
    condition     = aws_backup_vault.this[0].kms_key_arn == var.kms_key_id && aws_backup_vault_lock_configuration.this[0].max_retention_days == 35 && aws_backup_vault_lock_configuration.copies[0].min_retention_days == 7
    error_message = "The vaults use the environment's key and are locked: kept at least 7 and at most 35 days."
  }
}

run "the_backup_region_must_be_another_region" {
  command = plan
  variables {
    backup_region = "us-east-2"
  }
  expect_failures = [aws_kms_key.backup_copies]
}

run "production_needs_a_backup_region" {
  command = plan
  variables {
    env           = "production"
    ha            = true
    backup_region = null
  }
  expect_failures = [var.backup_region]
}

# Staging without backups (Aryan, 2026-12-16): RDS's own 1-day minimum and
# nothing else, neither AWS Backup's snapshots nor copies in another region.
run "staging_without_backups_keeps_only_rds_own_day" {
  command = plan
  variables {
    backup_region           = null
    snapshot_retention_days = 0
    pitr_retention_days     = 1
  }

  assert {
    condition     = aws_db_instance.this.backup_retention_period == 1 && length(aws_db_instance_automated_backups_replication.this) == 0 && length(aws_kms_key.backup_copies) == 0
    error_message = "Without backups the database keeps RDS's own one day of automated backups and copies nothing."
  }
  assert {
    condition     = length(aws_backup_vault.this) == 0 && length(aws_backup_vault.copies) == 0 && length(aws_backup_vault_lock_configuration.this) == 0 && length(aws_backup_plan.this) == 0 && length(aws_backup_selection.this) == 0 && length(aws_iam_role.backup) == 0
    error_message = "Without snapshots there is no AWS Backup vault, lock, plan, selection or role."
  }
}

run "production_keeps_its_daily_snapshots" {
  command = plan
  variables {
    env                     = "production"
    ha                      = true
    snapshot_retention_days = 0
  }
  expect_failures = [var.snapshot_retention_days]
}

run "outputs_name_the_endpoint_and_the_admin_secret" {
  command = apply
  assert {
    condition     = output.endpoint == "nexgile-staging-postgres.abc123.us-east-2.rds.amazonaws.com" && output.port == 5432
    error_message = "endpoint and port come from the instance."
  }
  assert {
    condition     = startswith(output.admin_secret_ref, "arn:aws:secretsmanager:") && output.publicly_accessible == false
    error_message = "admin_secret_ref is the managed secret's ARN, never the password."
  }
  assert {
    condition     = output.ca_bundle == "https://truststore.pki.rds.amazonaws.com/us-east-2/us-east-2-bundle.pem"
    error_message = "ca_bundle is the regional RDS trust store."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_conformance_run_leaves_no_snapshot_or_backup" {
  command = plan
  variables {
    env                 = "confab12cd"
    deletion_protection = false
  }

  assert {
    condition     = aws_db_instance.this.skip_final_snapshot && aws_db_instance.this.final_snapshot_identifier == null && aws_db_instance.this.delete_automated_backups && !aws_db_instance.this.deletion_protection
    error_message = "An OPS-17 conformance run's database is destroyed without a final snapshot, and its automated backups go with it."
  }
  assert {
    condition     = aws_db_instance.this.tags["nexgile:env"] == "conformance"
    error_message = "The database says conformance."
  }
  assert {
    condition     = length(aws_backup_vault_lock_configuration.this) == 0 && aws_backup_vault.this[0].force_destroy
    error_message = "A conformance run's vault is not locked, so it can be destroyed."
  }
}

run "a_conformance_run_may_skip_the_copies" {
  command = plan
  variables {
    env                 = "confab12cd"
    deletion_protection = false
    backup_region       = null
  }

  assert {
    condition     = length(aws_db_instance_automated_backups_replication.this) == 0 && length(aws_backup_vault.copies) == 0 && length(one(aws_backup_plan.this[0].rule).copy_action) == 0
    error_message = "Without a backup region nothing is copied."
  }
}
