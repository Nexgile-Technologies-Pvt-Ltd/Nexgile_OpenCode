# Tests of the Oracle Cloud kms folder (OPS-02 M2) on a mocked provider.

mock_provider "oci" {
  mock_resource "oci_kms_vault" {
    defaults = {
      management_endpoint = "https://aaaa-management.kms.us-ashburn-1.oraclecloud.com"
    }
  }
  mock_resource "oci_kms_key" {
    defaults = {
      id = "ocid1.key.oc1.iad.aaaa.bbbb"
    }
  }
}

variables {
  env = "staging"
  oci = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_rotated_hsm_key_per_purpose" {
  command = plan
  assert {
    condition     = oci_kms_vault.this.vault_type == "VIRTUAL_PRIVATE" && toset(keys(oci_kms_key.this)) == toset(["data", "workspace-secrets", "backups"])
    error_message = "One virtual private vault, one key per purpose."
  }
  assert {
    condition     = alltrue([for k in oci_kms_key.this : k.is_auto_rotation_enabled && one(k.auto_key_rotation_details).rotation_interval_in_days == 365 && k.protection_mode == "HSM" && one(k.key_shape).algorithm == "AES" && one(k.key_shape).length == 32])
    error_message = "AES-256 HSM keys rotate every 365 days."
  }
  assert {
    condition     = oci_kms_key.this["workspace-secrets"].display_name == "nexgile-staging-workspace-secrets"
    error_message = "Key names are the contract's aliases."
  }
}

run "rotation_cannot_be_turned_off" {
  command = plan
  variables {
    rotation_enabled = false
  }
  expect_failures = [var.rotation_enabled]
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [oci_kms_vault.this]
}

run "key_ids_are_key_ocids" {
  command = apply
  assert {
    condition     = alltrue([for id in values(output.key_ids) : startswith(id, "ocid1.key.")]) && length(output.key_ids) == 3
    error_message = "key_ids are key OCIDs."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_replica_region_is_refused_for_now" {
  command = plan
  variables {
    replica_region = "us-phoenix-1"
  }
  expect_failures = [terraform_data.replica_region]
}
