# Tests of the AWS postgres folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_db_instance" {
    defaults = {
      address = "nexgile-staging-postgres.abc123.us-east-2.rds.amazonaws.com"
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
}

variables {
  env           = "staging"
  instance_size = "db.m7g.large"
  storage_gb    = 50
  kms_key_id    = "arn:aws:kms:us-east-2:111111111111:key/data"
  subnet_ids    = ["subnet-aaaa", "subnet-bbbb"]
  allowed_from  = ["sg-0aaaaaaaaaaaaaaaa"]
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

run "production_has_a_standby_and_longer_retention" {
  command = plan
  variables {
    env            = "production"
    ha             = true
    storage_gb     = 100
    max_storage_gb = 500
  }
  assert {
    condition     = aws_db_instance.this.multi_az && aws_db_instance.this.backup_retention_period == 35 && aws_db_instance.this.max_allocated_storage == 500
    error_message = "Production: Multi-AZ, 35 days of point-in-time recovery, storage autoscaling."
  }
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
}
