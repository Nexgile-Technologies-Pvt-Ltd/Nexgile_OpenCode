# Tests of the Oracle Cloud postgres folder (OPS-02 M2) on a mocked provider.

mock_provider "oci" {
  mock_data "oci_kms_vaults" {
    defaults = {
      # Every attribute of a vault summary, as the mock needs the whole object.
      vaults = [{
        id                     = "ocid1.vault.oc1.iad.vvvv", display_name = "nexgile-staging", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", vault_type = "VIRTUAL_PRIVATE", state = "ACTIVE",
        crypto_endpoint        = null, management_endpoint = null, defined_tags = {}, freeform_tags = {}, external_key_manager_metadata = [], external_key_manager_metadata_summary = [],
        is_primary             = true, is_vault_replicable = false, replica_details = [], restore_from_file = [], restore_from_object_store = [], restore_trigger = false,
        restored_from_vault_id = null, time_created = null, time_of_deletion = null,
      }]
    }
  }
  mock_data "oci_core_subnet" {
    defaults = {
      vcn_id = "ocid1.vcn.oc1.iad.vcn"
    }
  }
  mock_resource "oci_vault_secret" {
    defaults = {
      id = "ocid1.vaultsecret.oc1.iad.admin"
    }
  }
  mock_resource "oci_core_network_security_group" {
    defaults = {
      id = "ocid1.networksecuritygroup.oc1.iad.database"
    }
  }
  mock_data "oci_psql_db_system_connection_detail" {
    defaults = {
      ca_certificate      = "mock CA certificate"
      primary_db_endpoint = [{ fqdn = "nexgile-staging-postgres.postgresql.us-ashburn-1.oci.oraclecloud.com", ip_address = "10.20.0.10", port = 5432 }]
    }
  }
}

variables {
  env           = "staging"
  instance_size = "PostgreSQL.VM.Standard.E5.Flex/2/16"
  storage_gb    = 50
  kms_key_id    = "ocid1.key.oc1.iad.aaaa.bbbb"
  subnet_ids    = ["ocid1.subnet.oc1.iad.private1", "ocid1.subnet.oc1.iad.private2"]
  allowed_from  = ["ocid1.networksecuritygroup.oc1.iad.api"]
  oci           = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  backup_region = "us-phoenix-1"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [data.oci_kms_vaults.env]
}

run "private_encrypted_and_recoverable" {
  command = plan
  assert {
    condition     = oci_psql_db_system.this.db_version == "16" && oci_psql_db_system.this.display_name == "nexgile-staging-postgres" && one(oci_psql_db_system.this.network_details).subnet_id == "ocid1.subnet.oc1.iad.private1"
    error_message = "PostgreSQL 16, named by the contract, in the first private subnet."
  }
  assert {
    condition     = one(oci_psql_db_system.this.storage_details).kms_key_id == var.kms_key_id && one(oci_psql_db_system.this.storage_details).is_regionally_durable
    error_message = "Storage is regionally durable and encrypted with the data key."
  }
  assert {
    condition     = one(one(oci_psql_db_system.this.management_policy).backup_policy).retention_days == 35 && oci_psql_db_system.this.instance_count == 1
    error_message = "Staging keeps 35 days of daily backups (OPS-06) and runs one instance."
  }
  assert {
    condition     = oci_psql_db_system.this.shape == "PostgreSQL.VM.Standard.E5.Flex" && oci_psql_db_system.this.instance_ocpu_count == 2 && oci_psql_db_system.this.instance_memory_size_in_gbs == 16
    error_message = "instance_size gives the shape, OCPUs and memory."
  }
  assert {
    condition     = one(one(oci_psql_configuration.this.db_configuration_overrides).items).overriden_config_value == "citext"
    error_message = "citext is enabled."
  }
}

run "the_admin_password_never_reaches_state" {
  command = plan
  assert {
    condition     = oci_vault_secret.admin.enable_auto_generation && length(oci_vault_secret.admin.secret_content) == 0 && "VAULT_SECRET" == one(one(oci_psql_db_system.this.credentials).password_details).password_type && one(one(oci_psql_db_system.this.credentials).password_details).secret_id == "ocid1.vaultsecret.oc1.iad.admin"
    error_message = "Vault generates the password and the database reads it from there."
  }
  assert {
    condition     = length(oci_identity_policy.service.statements) == 2 && alltrue([for s in oci_identity_policy.service.statements : strcontains(s, "request.principal.type = 'postgresqldbsystem'")])
    error_message = "Only the PostgreSQL service may read the secret and use the key."
  }
}

run "only_the_allowed_groups_connect" {
  command = plan
  assert {
    condition     = [for r in oci_core_network_security_group_security_rule.from_clients : r.source] == ["ocid1.networksecuritygroup.oc1.iad.api"] && one(one(oci_core_network_security_group_security_rule.from_clients["0"].tcp_options).destination_port_range).min == 5432
    error_message = "The database's group admits allowed_from's groups on 5432."
  }
  assert {
    condition     = oci_core_network_security_group_security_rule.to_database["0"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.api" && oci_core_network_security_group_security_rule.to_database["0"].direction == "EGRESS" && oci_core_network_security_group_security_rule.to_database["0"].destination == "ocid1.networksecuritygroup.oc1.iad.database"
    error_message = "Each allowed group may reach the database."
  }
}

run "an_address_range_is_refused" {
  command = plan
  variables {
    allowed_from = ["10.20.0.0/16"]
  }
  expect_failures = [oci_psql_db_system.this]
}

run "production_has_a_second_instance" {
  command = plan
  variables {
    env                 = "production"
    ha                  = true
    deletion_protection = true
  }
  assert {
    condition     = oci_psql_db_system.this.instance_count == 2 && one(one(oci_psql_db_system.this.management_policy).backup_policy).retention_days == 35
    error_message = "Production runs two instances and keeps 35 days of backups."
  }
}

run "outputs_after_apply" {
  command = apply
  assert {
    condition     = output.endpoint == "nexgile-staging-postgres.postgresql.us-ashburn-1.oci.oraclecloud.com" && output.port == 5432 && output.admin_secret_ref == "ocid1.vaultsecret.oc1.iad.admin" && output.ca_bundle == "mock CA certificate"
    error_message = "endpoint, port and ca_bundle come from the system's connection details."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

# OPS-06 step 3 (docs/cloud/backups.md)
run "daily_backups_kept_35_days_and_copied_to_the_backup_region" {
  command = plan
  assert {
    condition     = one(one(oci_psql_db_system.this.management_policy).backup_policy).retention_days == 35
    error_message = "Daily backups kept 35 days."
  }
  assert {
    condition     = one(one(one(oci_psql_db_system.this.management_policy).backup_policy).copy_policy).regions == tolist(["us-phoenix-1"]) && one(one(one(oci_psql_db_system.this.management_policy).backup_policy).copy_policy).retention_period == 35
    error_message = "Each daily backup is copied to the backup region and kept 35 days there."
  }
}

# Only the AWS folder takes snapshot_retention_days = 0 (staging without
# backups, Aryan 2026-12-16): Oracle Cloud keeps its daily backups.
run "daily_snapshots_cannot_be_turned_off_here" {
  command = plan
  variables {
    backup_region           = null
    snapshot_retention_days = 0
  }
  expect_failures = [oci_psql_db_system.this]
}
