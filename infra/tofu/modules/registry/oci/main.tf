# Oracle Cloud implementation of the registry module (OPS-02 M2): one private
# Container Registry repository per image (nexgile-<env>/<image>) in the
# environment's compartment, with immutable tags, and Vulnerability Scanning
# scanning every image in them. repository_urls use the region key
# (<key>.ocir.io/<namespace>/nexgile-<env>/<image>).
#
# Container Registry keeps images encrypted with Oracle-managed keys and takes
# no customer key, so kms_key_id has no setting here.

data "oci_identity_regions" "all" {}

data "oci_objectstorage_namespace" "this" {
  compartment_id = local.compartment

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the environment's compartment and region)."
    }
  }
}

locals {
  # Empty without var.oci, so the namespace lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
  region_key  = lower(try(one([for r in data.oci_identity_regions.all.regions : r.key if r.name == var.oci.region]), ""))
}

resource "oci_artifacts_container_repository" "this" {
  for_each       = toset(var.repositories)
  compartment_id = local.compartment
  display_name   = "nexgile-${var.env}/${each.key}"
  is_immutable   = var.immutable_tags
  is_public      = false
  freeform_tags  = local.freeform
}

resource "oci_vulnerability_scanning_container_scan_recipe" "this" {
  compartment_id = local.compartment
  display_name   = "nexgile-${var.env}"
  freeform_tags  = local.freeform

  scan_settings {
    scan_level = var.scan_on_push ? "STANDARD" : "NONE"
  }
}

resource "oci_vulnerability_scanning_container_scan_target" "this" {
  compartment_id           = local.compartment
  container_scan_recipe_id = oci_vulnerability_scanning_container_scan_recipe.this.id
  display_name             = "nexgile-${var.env}"
  freeform_tags            = local.freeform

  target_registry {
    compartment_id = local.compartment
    type           = "OCIR"
    repositories   = [for r in var.repositories : oci_artifacts_container_repository.this[r].display_name]
  }
}

locals {
  outputs = {
    repository_urls = { for r in var.repositories : r => "${local.region_key}.ocir.io/${data.oci_objectstorage_namespace.this.namespace}/${oci_artifacts_container_repository.this[r].display_name}" }
  }
}
