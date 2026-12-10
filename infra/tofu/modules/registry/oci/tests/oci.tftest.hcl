# Tests of the Oracle Cloud registry folder (OPS-02 M2) on a mocked provider.

mock_provider "oci" {
  mock_data "oci_identity_regions" {
    defaults = {
      regions = [{ key = "IAD", name = "us-ashburn-1" }, { key = "PHX", name = "us-phoenix-1" }]
    }
  }
  mock_data "oci_objectstorage_namespace" {
    defaults = {
      namespace = "nexgiletenancy"
    }
  }
}

variables {
  env        = "staging"
  kms_key_id = "ocid1.key.oc1.iad.aaaa.bbbb"
  oci        = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "repositories_are_private_immutable_and_scanned" {
  command = plan
  assert {
    condition     = alltrue([for r in oci_artifacts_container_repository.this : r.is_immutable && !r.is_public]) && oci_artifacts_container_repository.this["platform-api"].display_name == "nexgile-staging/platform-api"
    error_message = "One private repository per image, with immutable tags."
  }
  assert {
    condition     = one(oci_vulnerability_scanning_container_scan_recipe.this.scan_settings).scan_level == "STANDARD" && toset(one(oci_vulnerability_scanning_container_scan_target.this.target_registry).repositories) == toset(["nexgile-staging/platform-api", "nexgile-staging/cloud-runner"])
    error_message = "Vulnerability Scanning scans every repository."
  }
}

run "mutable_tags_are_refused" {
  command = plan
  variables {
    immutable_tags = false
  }
  expect_failures = [var.immutable_tags]
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [data.oci_objectstorage_namespace.this]
}

run "urls_use_the_region_key_and_namespace" {
  command = apply
  assert {
    condition     = output.repository_urls["platform-api"] == "iad.ocir.io/nexgiletenancy/nexgile-staging/platform-api"
    error_message = "repository_urls are <region key>.ocir.io/<namespace>/<repository>."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
