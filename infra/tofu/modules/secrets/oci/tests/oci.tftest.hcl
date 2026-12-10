# Tests of the Oracle Cloud secrets folder (OPS-02 M2) on a mocked provider.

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
  mock_resource "oci_vault_secret" {
    defaults = {
      id = "ocid1.vaultsecret.oc1.iad.ssss"
    }
  }
}

variables {
  env        = "staging"
  names      = ["DATABASE_URL", "SESSION_SECRET"]
  kms_key_id = "ocid1.key.oc1.iad.aaaa.bbbb"
  readers    = { DATABASE_URL = ["nexgile-staging-api"] }
  oci        = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "secrets_are_in_the_vault_with_the_data_key_and_a_placeholder" {
  command = plan
  assert {
    condition     = alltrue([for s in oci_vault_secret.this : s.vault_id == "ocid1.vault.oc1.iad.vvvv" && s.key_id == var.kms_key_id])
    error_message = "Secrets are in the environment's vault, encrypted with the data key."
  }
  assert {
    condition     = oci_vault_secret.this["DATABASE_URL"].secret_name == "nexgile-staging-DATABASE_URL" && oci_vault_secret.this["DATABASE_URL"].description == "nexgile/staging/DATABASE_URL"
    error_message = "Names carry the environment, descriptions the contract's path."
  }
  assert {
    condition     = alltrue([for s in oci_vault_secret.this : base64decode(one(s.secret_content).content) == "unset"])
    error_message = "Each secret starts with the placeholder, never a value."
  }
}

run "only_the_named_readers_get_access" {
  command = plan
  assert {
    condition     = length(oci_identity_policy.readers[0].statements) == 1 && startswith(oci_identity_policy.readers[0].statements[0], "Allow dynamic-group nexgile-staging-api to read secret-bundles in compartment id ocid1.compartment.oc1..aaaaaaaastaging where target.secret.id = ")
    error_message = "Each reader may read its own secret's bundles, and nothing else."
  }
}

run "a_wildcard_reader_is_refused" {
  command = plan
  variables {
    readers = { DATABASE_URL = ["*"] }
  }
  expect_failures = [var.readers]
}

run "a_reader_that_is_not_a_group_is_refused" {
  command = plan
  variables {
    readers = { DATABASE_URL = ["any-user where 1 = 1"] }
  }
  expect_failures = [oci_vault_secret.this]
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [data.oci_kms_vaults.env]
}

run "refs_are_secret_ocids" {
  command = apply
  assert {
    condition     = alltrue([for r in values(output.secret_refs) : startswith(r, "ocid1.vaultsecret.")]) && length(output.secret_refs) == 2
    error_message = "secret_refs are secret OCIDs, never values."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_replica_is_refused_for_now" {
  command = plan
  variables {
    replica = { region = "us-phoenix-1", kms_key_id = "a-key-in-us-phoenix-1" }
  }
  expect_failures = [terraform_data.replica]
}
