# Tests of the Google Cloud kms folder (OPS-02 M2) on a mocked provider.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
  mock_data "google_storage_project_service_account" {
    defaults = {
      email_address = "service-123@gs-project-accounts.iam.gserviceaccount.com"
    }
  }
  mock_resource "google_kms_crypto_key" {
    defaults = {
      id = "projects/nexgile-staging/locations/us-central1/keyRings/nexgile-staging/cryptoKeys/nexgile-staging-data"
    }
  }
}

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_rotated_key_per_purpose_in_the_region" {
  command = plan
  assert {
    condition     = google_kms_key_ring.this.location == "us-central1" && toset(keys(google_kms_crypto_key.this)) == toset(["data", "workspace-secrets", "backups"])
    error_message = "One key ring in the region, one key per purpose."
  }
  assert {
    condition     = alltrue([for k in google_kms_crypto_key.this : k.rotation_period == "7776000s" && k.destroy_scheduled_duration == "2592000s"])
    error_message = "Keys rotate every 90 days and are destroyed 30 days after a request."
  }
  assert {
    condition     = google_kms_crypto_key.this["workspace-secrets"].name == "nexgile-staging-workspace-secrets"
    error_message = "Key names are the contract's aliases."
  }
}

run "cloud_storage_may_use_every_key" {
  command = plan
  assert {
    condition     = toset(keys(google_kms_crypto_key_iam_member.gcs_agent)) == toset(["data", "workspace-secrets", "backups"]) && alltrue([for g in google_kms_crypto_key_iam_member.gcs_agent : g.role == "roles/cloudkms.cryptoKeyEncrypterDecrypter" && g.member == "serviceAccount:service-123@gs-project-accounts.iam.gserviceaccount.com"])
    error_message = "Cloud Storage's service agent encrypts and decrypts with each key, granted once per key."
  }
}

run "rotation_cannot_be_turned_off" {
  command = plan
  variables {
    rotation_enabled = false
  }
  expect_failures = [var.rotation_enabled]
}

run "key_ids_are_key_resource_names" {
  command = apply
  assert {
    condition     = alltrue([for id in values(output.key_ids) : startswith(id, "projects/")]) && length(output.key_ids) == 3
    error_message = "key_ids are Cloud KMS key resource names."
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
    replica_region = "us-east1"
  }
  expect_failures = [terraform_data.replica_region]
}
