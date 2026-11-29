# Provider-neutral part of the object-storage module: bucket names and the
# settings every implementation must apply. Every provider implementation
# keeps this file byte for byte.

locals {
  bucket_names = { for k, b in var.buckets : k => "${var.name_prefix}-${var.env}-${k}" }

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
    "nexgile:env"     = var.env
    "nexgile:service" = "object-storage"
  })
}
