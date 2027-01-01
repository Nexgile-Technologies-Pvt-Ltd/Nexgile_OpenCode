# Oracle Cloud implementation of the object-storage module (OPS-02 M2): Object
# Storage buckets in the environment's compartment, never public, encrypted
# with the given Vault key, with PLT-17's versioning and lifecycle. OCI refuses
# to delete a bucket that holds objects or versions, and the provider has no
# force option, so a bucket is never deleted with its data (an OPS-17
# conformance run that has buckets must empty them, every version, before its
# destroy).
#
# Object Storage itself acts on the buckets: it encrypts with the Vault key and
# runs the lifecycle rules. Each needs a policy for the region's Object Storage
# service, limited to these keys and these buckets, before the bucket or its
# rules exist (Oracle's statements).
#
# OCI has no CORS setting in either API (docs/cloud/object-storage.md), so a
# bucket with CORS rules is refused rather than created without them (#416).
#
# platform-api uses the s3 driver against OCI's S3 Compatibility API
# (PLT-19), which takes only a Customer Secret Key: an access key and a
# secret of one IAM user. A secret that OpenTofu created would sit in state,
# so this folder makes the group and its rights, and a person makes the user,
# adds it to the group and creates its key into the Vault secrets
# OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY
# (docs/cloud/infrastructure.md). The group may manage the objects of objects
# and exports and read those two buckets (S3's HeadBucket at startup), and
# nothing else: no other bucket, no bucket settings, no pre-authenticated
# requests.

locals {
  # Empty without var.oci, so the namespace lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  tenancy     = try(var.oci.tenancy_id, "")
  region      = try(var.oci.region, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
  namespace   = data.oci_objectstorage_namespace.this.namespace
  app_access  = { for k, b in var.buckets : k => b if contains(["objects", "exports"], k) }
  key_pattern = "^ocid1\\.key\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+\\.[a-z0-9]+$"
  service     = "objectstorage-${local.region}"
  # Keyed by bucket, so the plan knows how many there are when the keys exist
  # only after apply.
  keys = { for k, b in var.buckets : k => b.kms_key_id }

  # One rule list per bucket, in the contract's terms: incomplete uploads,
  # current objects, previous versions.
  rules = { for k, b in var.buckets : k => concat(
    [{ name = "abort-incomplete-uploads", action = "ABORT", target = "multipart-uploads", days = b.lifecycle.abort_incomplete_multipart_days }],
    b.lifecycle.expire_days == null ? [] : [{ name = "expire-objects", action = "DELETE", target = "objects", days = b.lifecycle.expire_days }],
    b.lifecycle.noncurrent_expire_days == null ? [] : [{ name = "expire-previous-versions", action = "DELETE", target = "previous-object-versions", days = b.lifecycle.noncurrent_expire_days }],
  ) }

  bucket_condition = "any {${join(", ", [for k in keys(var.buckets) : "target.bucket.name = '${local.bucket_names[k]}'"])}}"
  app_condition    = "any {${join(", ", [for k in keys(local.app_access) : "target.bucket.name = '${local.bucket_names[k]}'"])}}"
}

data "oci_objectstorage_namespace" "this" {
  compartment_id = local.tenancy

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
  }
}

# Object Storage encrypts each bucket with its key, and runs each bucket's
# lifecycle rules (Oracle: "Allow service objectstorage-<region> to use keys",
# and "to manage object-family" for lifecycle), here only on these buckets and
# keys.
resource "oci_identity_policy" "service" {
  compartment_id = local.compartment
  name           = "nexgile-${var.env}-object-storage-service"
  description    = "nexgile ${var.env}: Object Storage encrypts the buckets with their keys and runs their lifecycle rules (OPS-02 object-storage)."
  freeform_tags  = local.freeform
  statements = concat(
    distinct([for k in sort(keys(var.buckets)) : "Allow service ${local.service} to use keys in compartment id ${local.compartment} where target.key.id = '${local.keys[k]}'"]),
    ["Allow service ${local.service} to manage object-family in compartment id ${local.compartment} where ${local.bucket_condition}"],
  )
}

resource "oci_objectstorage_bucket" "this" {
  for_each       = var.buckets
  compartment_id = local.compartment
  namespace      = local.namespace
  name           = local.bucket_names[each.key]
  access_type    = "NoPublicAccess"
  kms_key_id     = each.value.kms_key_id
  versioning     = each.value.versioning ? "Enabled" : "Disabled"
  storage_tier   = "Standard"
  auto_tiering   = "Disabled"
  freeform_tags  = merge(local.freeform, { "nexgile_bucket" = each.key })

  # The key's grant comes first: OCI refuses a bucket whose key Object Storage may not use.
  depends_on = [oci_identity_policy.service]

  lifecycle {
    precondition {
      condition     = length(each.value.cors) == 0
      error_message = "OCI Object Storage has no CORS setting, so browsers cannot send ${each.key}'s requests to it: give it cors = [] on Oracle Cloud. How browsers upload and download on OCI is decided on #416."
    }
    precondition {
      condition     = can(regex(local.key_pattern, each.value.kms_key_id))
      error_message = "On Oracle Cloud, kms_key_id is a Vault key OCID (the kms module's key_ids)."
    }
  }
}

resource "oci_objectstorage_object_lifecycle_policy" "this" {
  for_each  = var.buckets
  namespace = local.namespace
  bucket    = oci_objectstorage_bucket.this[each.key].name

  dynamic "rules" {
    for_each = local.rules[each.key]
    content {
      name        = rules.value.name
      action      = rules.value.action
      target      = rules.value.target
      time_amount = rules.value.days
      time_unit   = "DAYS"
      is_enabled  = true
    }
  }

  # Object Storage checks its own rights on the bucket when the rules are set.
  depends_on = [oci_identity_policy.service]
}

resource "oci_identity_group" "platform_api" {
  count          = length(local.app_access) > 0 ? 1 : 0
  compartment_id = local.tenancy
  name           = "nexgile-${var.env}-api-storage"
  description    = "nexgile ${var.env}: the user whose Customer Secret Key platform-api's s3 driver uses (OPS-02 object-storage)."
  freeform_tags  = local.freeform
}

# What PLT-19's s3 driver on OCI asks of its user: read, write and delete
# objects and their versions (manage objects), and read the bucket, which S3's
# HeadBucket needs. Only objects and exports.
resource "oci_identity_policy" "platform_api" {
  count          = length(local.app_access) > 0 ? 1 : 0
  compartment_id = local.compartment
  name           = "nexgile-${var.env}-api-storage"
  description    = "nexgile ${var.env}: platform-api reads and writes objects and exports (OPS-02 object-storage)."
  freeform_tags  = local.freeform
  statements = [
    "Allow group id ${oci_identity_group.platform_api[0].id} to read buckets in compartment id ${local.compartment} where ${local.app_condition}",
    "Allow group id ${oci_identity_group.platform_api[0].id} to manage objects in compartment id ${local.compartment} where ${local.app_condition}",
  ]
}

locals {
  # The S3 Compatibility API's path-style endpoint, which the s3 driver signs
  # for (OBJECT_STORAGE_FORCE_PATH_STYLE is true once an endpoint is set) and
  # storage.ts check reads the namespace and region from.
  s3_endpoint = "https://${local.namespace}.compat.objectstorage.${local.region}.oraclecloud.com"

  outputs = {
    endpoint               = local.s3_endpoint
    public_endpoint        = local.s3_endpoint
    platform_api_identity  = length(local.app_access) > 0 ? oci_identity_group.platform_api[0].id : ""
    platform_api_principal = length(local.app_access) > 0 ? oci_identity_group.platform_api[0].id : ""
    # SigV4 against OCI signs with the region identifier, not the driver's
    # default us-east-1.
    driver_settings = { OBJECT_STORAGE_REGION = local.region }
    # Nothing private connects to a bucket: an origin on OCI reads it through
    # the native API.
    cdn_origins = { for k, b in oci_objectstorage_bucket.this : k => { host = "objectstorage.${local.region}.oraclecloud.com", private_link_target_id = "" } if contains(["web-static", "web-frames"], k) }
    replica     = null
  }
}

# OPS-06 step 5 on Oracle Cloud is a bucket replication policy to a bucket in
# replica_region, which needs a provider for that region that this module does
# not take yet. It is written with the OCI conformance account (#580 D); until
# then a replica_region here is refused rather than ignored.
resource "terraform_data" "replica_region" {
  count = var.replica_region == null ? 0 : 1
  input = var.replica_region

  lifecycle {
    precondition {
      condition     = var.replica_region == null
      error_message = "replica_region is not supported on Oracle Cloud yet: the objects bucket's replication policy comes with the OCI conformance account (OPS-06, #580 D)."
    }
  }
}
