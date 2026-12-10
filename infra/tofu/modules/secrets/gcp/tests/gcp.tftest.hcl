# Tests of the Google Cloud secrets folder (OPS-02 M2) on a mocked provider.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
  mock_resource "google_secret_manager_secret" {
    defaults = {
      id = "projects/nexgile-staging/secrets/nexgile-staging-DATABASE_URL"
    }
  }
}

variables {
  env        = "staging"
  names      = ["DATABASE_URL", "PLATFORM_OPERATOR_TOKEN"]
  kms_key_id = "projects/nexgile-staging/locations/us-central1/keyRings/nexgile-staging/cryptoKeys/nexgile-staging-data"
  readers = {
    DATABASE_URL = ["serviceAccount:nexgile-staging-api@nexgile-staging.iam.gserviceaccount.com"]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "secrets_are_regional_encrypted_and_empty" {
  command = plan
  assert {
    condition     = google_secret_manager_secret.this["DATABASE_URL"].secret_id == "nexgile-staging-DATABASE_URL" && google_secret_manager_secret.this["DATABASE_URL"].annotations["path"] == "nexgile/staging/DATABASE_URL"
    error_message = "Secrets are nexgile-<env>-<NAME>, annotated with the contract's path."
  }
  assert {
    condition     = alltrue([for s in google_secret_manager_secret.this : one(one(s.replication[0].user_managed[0].replicas).customer_managed_encryption).kms_key_name == var.kms_key_id])
    error_message = "Every secret is encrypted with the data key."
  }
}

run "only_the_named_readers_get_access" {
  command = plan
  assert {
    condition     = length(google_secret_manager_secret_iam_member.readers) == 1 && google_secret_manager_secret_iam_member.readers["DATABASE_URL 0"].role == "roles/secretmanager.secretAccessor" && google_secret_manager_secret_iam_member.readers["DATABASE_URL 0"].member == "serviceAccount:nexgile-staging-api@nexgile-staging.iam.gserviceaccount.com"
    error_message = "One accessor grant per reader, on that secret alone."
  }
}

run "a_wildcard_reader_is_refused" {
  command = plan
  variables {
    readers = { DATABASE_URL = ["*"] }
  }
  expect_failures = [var.readers]
}

run "refs_are_secret_resource_names" {
  command = apply
  assert {
    condition     = alltrue([for r in values(output.secret_refs) : startswith(r, "projects/")])
    error_message = "secret_refs are Secret Manager resource names, never values."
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
    replica = { region = "us-east1", kms_key_id = "a-key-in-us-east1" }
  }
  expect_failures = [terraform_data.replica]
}
