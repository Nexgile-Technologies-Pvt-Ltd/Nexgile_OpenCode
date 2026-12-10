# Tests of the Oracle Cloud object-storage folder (OPS-02 M2) on a mocked
# provider. The buckets are staging's, as in the contract test, without CORS,
# which OCI has no setting for.

mock_provider "oci" {
  mock_data "oci_objectstorage_namespace" {
    defaults = {
      namespace = "axaxnpcrorw5"
    }
  }
  mock_resource "oci_identity_group" {
    defaults = {
      id = "ocid1.group.oc1..aaaaaaaaapistorage"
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
  buckets = {
    objects = {
      versioning = true
      kms_key_id = "ocid1.key.oc1.iad.aaaa.data"
      lifecycle  = { noncurrent_expire_days = 35 }
    }
    exports = {
      versioning = false
      kms_key_id = "ocid1.key.oc1.iad.aaaa.data"
      lifecycle  = { expire_days = 8 }
    }
    web-static = { versioning = true, kms_key_id = "ocid1.key.oc1.iad.aaaa.data" }
    web-frames = { versioning = true, kms_key_id = "ocid1.key.oc1.iad.aaaa.data" }
    backups    = { versioning = true, kms_key_id = "ocid1.key.oc1.iad.aaaa.backups" }
  }
}

run "buckets_are_private_encrypted_and_in_the_compartment" {
  command = plan
  assert {
    condition     = toset(keys(oci_objectstorage_bucket.this)) == toset(["objects", "exports", "web-static", "web-frames", "backups"])
    error_message = "One bucket per key."
  }
  assert {
    condition     = alltrue([for k, b in oci_objectstorage_bucket.this : b.access_type == "NoPublicAccess" && b.name == "nexgile-staging-${k}" && b.namespace == "axaxnpcrorw5" && b.compartment_id == var.oci.compartment_id])
    error_message = "Every bucket is private, named <prefix>-<env>-<key>, in the tenancy's namespace and the environment's compartment."
  }
  assert {
    condition     = alltrue([for k, b in oci_objectstorage_bucket.this : b.kms_key_id == var.buckets[k].kms_key_id])
    error_message = "Every bucket uses its own key."
  }
  assert {
    condition     = alltrue([for k, b in oci_objectstorage_bucket.this : b.storage_tier == "Standard" && b.auto_tiering == "Disabled"])
    error_message = "Buckets stay in the Standard tier, which lifecycle rules and the s3 driver's reads need at once."
  }
  assert {
    condition     = alltrue([for k, b in oci_objectstorage_bucket.this : b.freeform_tags["nexgile_env"] == "staging" && b.freeform_tags["nexgile_service"] == "object-storage" && b.freeform_tags["nexgile_owner"] == "platform" && b.freeform_tags["nexgile_bucket"] == k])
    error_message = "Every bucket carries the module's tags, in OCI's key form, and its own key."
  }
}

run "plt17_versioning" {
  command = plan
  assert {
    condition     = oci_objectstorage_bucket.this["objects"].versioning == "Enabled" && oci_objectstorage_bucket.this["backups"].versioning == "Enabled" && oci_objectstorage_bucket.this["exports"].versioning == "Disabled"
    error_message = "objects and backups are versioned, exports is not."
  }
}

run "plt17_lifecycle_rules_are_what_storage_check_reads" {
  command = plan
  assert {
    condition = toset([for r in oci_objectstorage_object_lifecycle_policy.this["objects"].rules : "${r.name} ${r.action} ${r.target} ${r.time_amount} ${r.time_unit} ${r.is_enabled}"]) == toset([
      "abort-incomplete-uploads ABORT multipart-uploads 1 DAYS true",
      "expire-previous-versions DELETE previous-object-versions 35 DAYS true",
    ])
    error_message = "objects aborts incomplete uploads after 1 day and deletes previous versions after 35, and nothing else."
  }
  assert {
    condition = toset([for r in oci_objectstorage_object_lifecycle_policy.this["exports"].rules : "${r.name} ${r.action} ${r.target} ${r.time_amount} ${r.time_unit} ${r.is_enabled}"]) == toset([
      "abort-incomplete-uploads ABORT multipart-uploads 1 DAYS true",
      "expire-objects DELETE objects 8 DAYS true",
    ])
    error_message = "exports aborts incomplete uploads after 1 day and deletes objects after 8."
  }
  assert {
    condition     = [for r in oci_objectstorage_object_lifecycle_policy.this["web-static"].rules : r.name] == ["abort-incomplete-uploads"]
    error_message = "A bucket without expiry only aborts incomplete uploads."
  }
  assert {
    condition     = alltrue([for k, p in oci_objectstorage_object_lifecycle_policy.this : p.bucket == "nexgile-staging-${k}" && p.namespace == "axaxnpcrorw5"])
    error_message = "Every bucket has its own lifecycle policy."
  }
}

run "the_abort_window_and_expiry_follow_the_inputs" {
  command = plan
  variables {
    buckets = {
      exports = { versioning = false, kms_key_id = "ocid1.key.oc1.iad.aaaa.data", lifecycle = { expire_days = 30, abort_incomplete_multipart_days = 7 } }
    }
  }
  assert {
    condition = toset([for r in oci_objectstorage_object_lifecycle_policy.this["exports"].rules : "${r.name} ${r.time_amount}"]) == toset([
      "abort-incomplete-uploads 7",
      "expire-objects 30",
    ])
    error_message = "The rules take the bucket's own days."
  }
}

run "object_storage_may_use_these_keys_and_run_rules_on_these_buckets_only" {
  command = plan
  assert {
    condition = oci_identity_policy.service.statements == tolist([
      "Allow service objectstorage-us-ashburn-1 to use keys in compartment id ocid1.compartment.oc1..aaaaaaaastaging where target.key.id = 'ocid1.key.oc1.iad.aaaa.backups'",
      "Allow service objectstorage-us-ashburn-1 to use keys in compartment id ocid1.compartment.oc1..aaaaaaaastaging where target.key.id = 'ocid1.key.oc1.iad.aaaa.data'",
      "Allow service objectstorage-us-ashburn-1 to manage object-family in compartment id ocid1.compartment.oc1..aaaaaaaastaging where any {target.bucket.name = 'nexgile-staging-backups', target.bucket.name = 'nexgile-staging-exports', target.bucket.name = 'nexgile-staging-objects', target.bucket.name = 'nexgile-staging-web-frames', target.bucket.name = 'nexgile-staging-web-static'}",
    ])
    error_message = "The region's Object Storage service may use each key once, and act on these buckets alone."
  }
  assert {
    condition     = oci_identity_policy.service.compartment_id == var.oci.compartment_id
    error_message = "The service's policy is the environment's compartment's."
  }
}

run "platform_api_gets_objects_and_exports_only" {
  command = apply
  assert {
    condition     = length(oci_identity_group.platform_api) == 1 && oci_identity_group.platform_api[0].name == "nexgile-staging-api-storage" && oci_identity_group.platform_api[0].compartment_id == var.oci.tenancy_id
    error_message = "One group for platform-api's storage user, in the tenancy, where OCI keeps groups."
  }
  assert {
    condition = oci_identity_policy.platform_api[0].statements == tolist([
      "Allow group id ocid1.group.oc1..aaaaaaaaapistorage to read buckets in compartment id ocid1.compartment.oc1..aaaaaaaastaging where any {target.bucket.name = 'nexgile-staging-exports', target.bucket.name = 'nexgile-staging-objects'}",
      "Allow group id ocid1.group.oc1..aaaaaaaaapistorage to manage objects in compartment id ocid1.compartment.oc1..aaaaaaaastaging where any {target.bucket.name = 'nexgile-staging-exports', target.bucket.name = 'nexgile-staging-objects'}",
    ])
    error_message = "The group reads and writes the objects of objects and exports, and reads those two buckets: no other bucket, no settings, no pre-authenticated requests."
  }
  assert {
    condition     = output.platform_api_identity == "ocid1.group.oc1..aaaaaaaaapistorage"
    error_message = "platform_api_identity is the group, whose member's key the s3 driver uses."
  }
}

run "the_s3_driver_gets_the_compatibility_endpoint_and_region" {
  command = apply
  assert {
    condition     = output.endpoint == "https://axaxnpcrorw5.compat.objectstorage.us-ashburn-1.oraclecloud.com" && output.public_endpoint == output.endpoint
    error_message = "The s3 driver and signed URLs use the S3 Compatibility endpoint of the namespace and region, which storage.ts check parses."
  }
  assert {
    condition     = output.driver_settings == { OBJECT_STORAGE_REGION = "us-ashburn-1" }
    error_message = "The driver signs for the OCI region, not us-east-1."
  }
  assert {
    condition     = output.cdn_origins == { "web-static" = { host = "objectstorage.us-ashburn-1.oraclecloud.com", private_link_target_id = "" }, "web-frames" = { host = "objectstorage.us-ashburn-1.oraclecloud.com", private_link_target_id = "" } }
    error_message = "web-static and web-frames are read through the native API, with no private connection."
  }
  assert {
    condition     = output.bucket_names["objects"] == "nexgile-staging-objects" && output.bucket_settings["objects"].public_access_blocked && output.bucket_settings["exports"].expire_days == 8
    error_message = "The contract's names and settings come through."
  }
}

run "without_objects_or_exports_platform_api_gets_nothing" {
  command = plan
  variables {
    buckets = {
      backups = { versioning = true, kms_key_id = "ocid1.key.oc1.iad.aaaa.backups" }
    }
  }
  assert {
    condition     = length(oci_identity_group.platform_api) == 0 && length(oci_identity_policy.platform_api) == 0 && output.platform_api_identity == ""
    error_message = "No group, and no grant, where there is nothing for platform-api."
  }
  assert {
    condition     = oci_identity_policy.service.statements[1] == "Allow service objectstorage-us-ashburn-1 to manage object-family in compartment id ocid1.compartment.oc1..aaaaaaaastaging where any {target.bucket.name = 'nexgile-staging-backups'}"
    error_message = "With one bucket, the service acts on that bucket alone."
  }
}

run "cors_rules_are_refused_rather_than_dropped" {
  command = plan
  variables {
    buckets = {
      objects = {
        versioning = true
        kms_key_id = "ocid1.key.oc1.iad.aaaa.data"
        lifecycle  = { noncurrent_expire_days = 35 }
        cors       = [{ allowed_methods = ["PUT"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
      }
    }
  }
  expect_failures = [oci_objectstorage_bucket.this["objects"]]
}

run "a_key_that_is_not_a_vault_key_is_refused" {
  command = plan
  variables {
    buckets = {
      backups = { versioning = true, kms_key_id = "projects/p/locations/us-central1/keyRings/r/cryptoKeys/backups" }
    }
  }
  expect_failures = [oci_objectstorage_bucket.this["backups"]]
}

run "the_tenancy_compartment_and_region_are_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [data.oci_objectstorage_namespace.this]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_conformance_run_carries_its_run_in_names_and_tags" {
  command = plan
  variables {
    env = "confab12cd"
  }
  assert {
    condition     = alltrue([for b in oci_objectstorage_bucket.this : b.freeform_tags["nexgile_env"] == "conformance" && startswith(b.name, "nexgile-confab12cd-")])
    error_message = "An OPS-17 conformance run's buckets carry its run in their names and are tagged conformance."
  }
}

# OPS-06 step 5: not on Oracle Cloud yet (#580 D); refused, not ignored
run "a_replica_region_is_refused_for_now" {
  command = plan
  variables {
    replica_region = "us-phoenix-1"
  }
  expect_failures = [terraform_data.replica_region]
}
