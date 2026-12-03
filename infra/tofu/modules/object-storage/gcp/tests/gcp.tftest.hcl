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
    error_message = "platform-api's service account is object admin on objects and exports alone."
  }
  assert {
    condition     = output.public_endpoint == "https://storage.googleapis.com"
    error_message = "Signed URLs use storage.googleapis.com."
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
