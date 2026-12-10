# Provider-neutral part of the object-storage module: bucket names and the
# settings every implementation must apply. Every provider implementation
# keeps this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  bucket_names = { for k, b in var.buckets : k => "${var.name_prefix}-${var.env}-${k}" }
  # OPS-06: the objects bucket's replica in replica_region, where the cloud
  # replicates between buckets.
  replica_name = "${var.name_prefix}-${var.env}-objects-replica"

  # The settings an implementation applies and `storage.ts check` (PLT-17) reads back.
  bucket_settings = { for k, b in var.buckets : k => {
    name                            = local.bucket_names[k]
    versioning                      = b.versioning
    public_access_blocked           = true
    encryption_key                  = b.kms_key_id
    expire_days                     = b.lifecycle.expire_days
    noncurrent_expire_days          = b.lifecycle.noncurrent_expire_days
    abort_incomplete_multipart_days = b.lifecycle.abort_incomplete_multipart_days
    cors                            = b.cors
  } }

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "object-storage"
  })
}
