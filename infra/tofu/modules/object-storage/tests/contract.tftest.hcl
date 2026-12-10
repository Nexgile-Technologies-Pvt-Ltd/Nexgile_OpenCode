# Contract tests of the object-storage module (OPS-02 M1): no cloud account
# needed. The default variables are the staging buckets of OPS-02's scope.

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
  buckets = {
    objects = {
      versioning = true
      kms_key_id = "stub-key-staging-data"
      lifecycle  = { noncurrent_expire_days = 35 }
      cors       = [{ allowed_methods = ["PUT"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    exports = {
      versioning = false
      kms_key_id = "stub-key-staging-data"
      lifecycle  = { expire_days = 8 }
      cors       = [{ allowed_methods = ["PUT", "GET"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    web-static = { versioning = true, kms_key_id = "stub-key-staging-data" }
    web-frames = { versioning = true, kms_key_id = "stub-key-staging-data" }
    backups    = { versioning = true, kms_key_id = "stub-key-staging-backups" }
  }
}

run "five_buckets_encrypted_private_with_plt17_settings" {
  command = plan

  assert {
    condition     = output.bucket_names["objects"] == "nexgile-staging-objects" && output.bucket_names["exports"] == "nexgile-staging-exports"
    error_message = "Bucket names are nexgile-<env>-<key>."
  }
  assert {
    condition     = alltrue([for k, s in output.bucket_settings : s.public_access_blocked && s.encryption_key != ""])
    error_message = "Every bucket blocks public access and is encrypted."
  }
  assert {
    condition     = output.bucket_settings["objects"].versioning && !output.bucket_settings["exports"].versioning
    error_message = "objects is versioned, exports is not."
  }
  assert {
    condition     = output.bucket_settings["exports"].expire_days == 8 && output.bucket_settings["objects"].noncurrent_expire_days == 35
    error_message = "exports expires after 8 days; old versions in objects after 35 days."
  }
  assert {
    condition     = alltrue([for k, s in output.bucket_settings : s.abort_incomplete_multipart_days == 1])
    error_message = "Incomplete multipart uploads are aborted after 1 day by default."
  }
  assert {
    condition     = output.endpoint != "" && output.public_endpoint != "" && output.platform_api_identity != ""
    error_message = "Every output of the contract must be present."
  }
  assert {
    condition     = alltrue([for k, v in output.driver_settings : can(regex("^OBJECT_STORAGE_[A-Z_]+$", k)) && v != ""])
    error_message = "driver_settings are platform-api's OBJECT_STORAGE_* settings, each with a value."
  }
  assert {
    condition     = toset(keys(output.cdn_origins)) == toset(["web-static", "web-frames"]) && output.cdn_origins["web-static"].host == "nexgile-staging-web-static.stub.invalid"
    error_message = "cdn_origins names the origin of web-static and web-frames, and of no other bucket."
  }
}

run "allowed_cidrs_are_narrow_public_ranges" {
  command = plan
  variables {
    allowed_cidrs = ["203.0.113.7/32", "198.51.100.0/24"]
  }
}

run "an_open_or_private_allowed_range_is_refused" {
  command = plan
  variables {
    allowed_cidrs = ["0.0.0.0/0", "10.1.2.3/32", "203.0.113.0/16", "2001:db8::1/128"]
  }
  expect_failures = [var.allowed_cidrs]
}

run "public_defaults_to_false" {
  command = plan

  assert {
    condition     = alltrue([for k, b in var.buckets : b.public == false])
    error_message = "public must default to false."
  }
}

run "public_bucket_is_refused" {
  command = plan
  variables {
    buckets = { web-static = { versioning = true, kms_key_id = "k", public = true } }
  }
  expect_failures = [var.buckets]
}

run "unencrypted_bucket_is_refused" {
  command = plan
  variables {
    buckets = { web-static = { versioning = true, kms_key_id = "" } }
  }
  expect_failures = [var.buckets]
}

run "wildcard_cors_origin_is_refused" {
  command = plan
  variables {
    buckets = { objects = { versioning = true, kms_key_id = "k", lifecycle = { noncurrent_expire_days = 35 }, cors = [{ allowed_methods = ["PUT"], allowed_origins = ["*"] }] } }
  }
  expect_failures = [var.buckets]
}

run "http_cors_origin_is_refused" {
  command = plan
  variables {
    buckets = { objects = { versioning = true, kms_key_id = "k", lifecycle = { noncurrent_expire_days = 35 }, cors = [{ allowed_methods = ["PUT"], allowed_origins = ["http://app.example.invalid"] }] } }
  }
  expect_failures = [var.buckets]
}

run "get_from_browsers_on_objects_is_refused" {
  command = plan
  variables {
    buckets = { objects = { versioning = true, kms_key_id = "k", lifecycle = { noncurrent_expire_days = 35 }, cors = [{ allowed_methods = ["PUT", "GET"], allowed_origins = ["https://app.example.invalid"] }] } }
  }
  expect_failures = [var.buckets]
}

run "cors_on_web_static_is_refused" {
  command = plan
  variables {
    buckets = { web-static = { versioning = true, kms_key_id = "k", cors = [{ allowed_methods = ["PUT"], allowed_origins = ["https://app.example.invalid"] }] } }
  }
  expect_failures = [var.buckets]
}

run "unversioned_objects_is_refused" {
  command = plan
  variables {
    buckets = { objects = { versioning = false, kms_key_id = "k", lifecycle = { noncurrent_expire_days = 35 } } }
  }
  expect_failures = [var.buckets]
}

run "versioned_exports_is_refused" {
  command = plan
  variables {
    buckets = { exports = { versioning = true, kms_key_id = "k", lifecycle = { expire_days = 8 } } }
  }
  expect_failures = [var.buckets]
}

run "exports_expiring_before_the_sweep_is_refused" {
  command = plan
  variables {
    buckets = { exports = { versioning = false, kms_key_id = "k", lifecycle = { expire_days = 3 } } }
  }
  expect_failures = [var.buckets]
}

run "unversioned_backups_is_refused" {
  command = plan
  variables {
    buckets = { backups = { versioning = false, kms_key_id = "k" } }
  }
  expect_failures = [var.buckets]
}

run "production_without_deletion_protection_is_refused" {
  command = plan
  variables {
    env                 = "production"
    deletion_protection = false
  }
  expect_failures = [var.deletion_protection]
}

run "a_conformance_run_says_conformance" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = local.conformance && local.tags["nexgile:env"] == "conformance"
    error_message = "An OPS-17 conformance run (env conf<run>) tags its resources nexgile:env = conformance."
  }
}

run "a_conformance_env_without_its_run_is_refused" {
  command = plan
  variables {
    env = "conf"
  }
  expect_failures = [var.env]
}

run "a_conformance_env_longer_than_production_is_refused" {
  command = plan
  variables {
    env = "conformance"
  }
  expect_failures = [var.env]
}

# OPS-06 step 5
run "a_replica_region_names_the_replica" {
  command = plan
  variables {
    replica_region = "us-west-2"
  }
  assert {
    condition     = output.replica.bucket == "nexgile-staging-objects-replica" && output.replica.region == "us-west-2"
    error_message = "The replica of objects is <prefix>-<env>-objects-replica in replica_region."
  }
}

run "no_replica_without_a_replica_region" {
  command = plan
  assert {
    condition     = output.replica == null
    error_message = "Without replica_region nothing is copied."
  }
}

run "a_replica_region_is_a_region_name" {
  command = plan
  variables {
    replica_region = "West US"
  }
  expect_failures = [var.replica_region]
}
