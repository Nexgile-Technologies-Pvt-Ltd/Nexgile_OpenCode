# Tests of the Google Cloud object-storage folder (OPS-02 M2) on a mocked
# provider. The buckets are staging's, as in the contract test.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
  mock_resource "google_service_account" {
    defaults = {
      email = "nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"
      name  = "projects/nexgile-staging/serviceAccounts/nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"
    }
  }
}

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
  buckets = {
    objects = {
      versioning = true
      kms_key_id = "projects/p/locations/us-central1/keyRings/r/cryptoKeys/data"
      lifecycle  = { noncurrent_expire_days = 35 }
      cors       = [{ allowed_methods = ["PUT"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    exports = {
      versioning = false
      kms_key_id = "projects/p/locations/us-central1/keyRings/r/cryptoKeys/data"
      lifecycle  = { expire_days = 8 }
      cors       = [{ allowed_methods = ["PUT", "GET"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    web-static = { versioning = true, kms_key_id = "projects/p/locations/us-central1/keyRings/r/cryptoKeys/data" }
    backups    = { versioning = true, kms_key_id = "projects/p/locations/us-central1/keyRings/r/cryptoKeys/backups" }
  }
}

run "buckets_are_private_encrypted_and_kept" {
  command = plan
  assert {
    condition     = alltrue([for b in google_storage_bucket.this : b.uniform_bucket_level_access && b.public_access_prevention == "enforced" && !b.force_destroy])
    error_message = "Uniform access, public access prevented, never force-deleted."
  }
  assert {
    condition     = alltrue([for k, b in google_storage_bucket.this : b.encryption[0].default_kms_key_name == var.buckets[k].kms_key_id])
    error_message = "Every bucket uses its key."
  }
}

run "plt17_versioning_lifecycle_and_cors" {
  command = plan
  assert {
    condition     = google_storage_bucket.this["objects"].versioning[0].enabled && !google_storage_bucket.this["exports"].versioning[0].enabled
    error_message = "objects is versioned, exports is not."
  }
  assert {
    condition     = anytrue([for r in google_storage_bucket.this["exports"].lifecycle_rule : one(r.action).type == "Delete" && one(r.condition).age == 8])
    error_message = "exports deletes objects after 8 days."
  }
  assert {
    condition     = anytrue([for r in google_storage_bucket.this["objects"].lifecycle_rule : one(r.condition).days_since_noncurrent_time == 35])
    error_message = "Old versions in objects go after 35 days."
  }
  assert {
    condition     = length(google_storage_bucket.this["web-static"].cors) == 0 && length(google_storage_bucket.this["exports"].cors) == 1
    error_message = "Only objects and exports take browser requests."
  }
}

run "platform_api_gets_objects_and_exports_only" {
  command = apply
  assert {
    condition     = toset(keys(google_storage_bucket_iam_member.platform_api)) == toset(["objects", "exports"]) && output.platform_api_identity == "nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"
    error_message = "platform-api's service account reaches objects and exports alone."
  }
  assert {
    condition     = alltrue([for k, m in google_storage_bucket_iam_member.platform_api : m.role == "roles/storage.objectUser" && m.bucket == "nexgile-staging-${k}" && m.member == "serviceAccount:nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"])
    error_message = "It reads and writes objects (Storage Object User), and may not change who else can."
  }
  assert {
    condition     = toset(keys(google_storage_bucket_iam_member.platform_api_check)) == toset(["objects", "exports"]) && alltrue([for k, m in google_storage_bucket_iam_member.platform_api_check : m.role == "roles/storage.legacyBucketReader" && m.bucket == "nexgile-staging-${k}" && m.member == "serviceAccount:nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"])
    error_message = "storage.ts check reads the settings of objects and exports (storage.buckets.get)."
  }
  assert {
    condition     = length(google_service_account_iam_member.platform_api_signs) == 1 && google_service_account_iam_member.platform_api_signs[0].role == "roles/iam.serviceAccountTokenCreator" && google_service_account_iam_member.platform_api_signs[0].service_account_id == "projects/nexgile-staging/serviceAccounts/nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com" && google_service_account_iam_member.platform_api_signs[0].member == "serviceAccount:nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"
    error_message = "It signs URLs as itself (signBlob takes Token Creator on its own account, and on no other)."
  }
  assert {
    condition     = output.public_endpoint == "https://storage.googleapis.com"
    error_message = "Signed URLs use storage.googleapis.com."
  }
  assert {
    condition     = length(output.driver_settings) == 0
    error_message = "The gcs driver needs nothing more: it signs as the metadata server's account."
  }
}

run "without_objects_or_exports_platform_api_gets_nothing" {
  command = plan
  variables {
    buckets = {
      backups = { versioning = true, kms_key_id = "projects/p/locations/us-central1/keyRings/r/cryptoKeys/backups" }
    }
  }

  assert {
    condition     = length(google_service_account.platform_api) == 0 && length(google_storage_bucket_iam_member.platform_api) == 0 && length(google_storage_bucket_iam_member.platform_api_check) == 0 && length(google_service_account_iam_member.platform_api_signs) == 0 && output.platform_api_identity == ""
    error_message = "No platform-api account, and no grant, where there is nothing for platform-api."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_conformance_run_deletes_its_buckets_with_their_objects" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = alltrue([for b in google_storage_bucket.this : b.force_destroy && b.labels["nexgile_env"] == "conformance" && startswith(b.name, "nexgile-confab12cd-")])
    error_message = "An OPS-17 conformance run's buckets carry its run in their names and are destroyed with their objects."
  }
}

# OPS-06 step 5: objects becomes a dual-region bucket with turbo replication
run "objects_is_dual_region_with_a_replica_region" {
  command = plan
  variables {
    replica_region = "us-east1"
  }
  assert {
    condition     = google_storage_bucket.this["objects"].location == "US" && google_storage_bucket.this["objects"].rpo == "ASYNC_TURBO" && one(google_storage_bucket.this["objects"].custom_placement_config).data_locations == toset(["US-CENTRAL1", "US-EAST1"])
    error_message = "objects keeps a second copy in the backup region within 15 minutes."
  }
  assert {
    condition     = google_storage_bucket.this["exports"].location == "US-CENTRAL1" && output.replica == null
    error_message = "exports stays in one region, and the gcs driver needs no replica bucket."
  }
}

run "the_dual_region_stays_in_one_multi_region" {
  command = plan
  variables {
    replica_region = "europe-west1"
  }
  expect_failures = [google_storage_bucket.this["objects"]]
}
