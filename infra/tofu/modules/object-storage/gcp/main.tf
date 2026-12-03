# Google Cloud implementation of the object-storage module (OPS-02 M2): Cloud
# Storage buckets with uniform access, public access prevented, the given key,
# PLT-17's versioning, lifecycle and CORS, and never force-deleted. Cloud
# Storage's service agent may use the keys (kms/gcp grants it once per key, and
# its key_ids wait for the grant); platform-api reads and writes
# objects and exports as its own service account (bound to its pods through
# Workload Identity by the api-service folder).

data "google_client_config" "current" {}

locals {
  labels     = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
  app_access = { for k, b in var.buckets : k => b if contains(["objects", "exports"], k) }
}

resource "google_storage_bucket" "this" {
  for_each                    = var.buckets
  name                        = local.bucket_names[each.key]
  location                    = upper(data.google_client_config.current.region)
  force_destroy               = local.conformance
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  labels                      = merge(local.labels, { "nexgile_bucket" = each.key })

  versioning {
    enabled = each.value.versioning
  }

  encryption {
    default_kms_key_name = each.value.kms_key_id
  }

  lifecycle_rule {
    action {
      type = "AbortIncompleteMultipartUpload"
    }
    condition {
      age = each.value.lifecycle.abort_incomplete_multipart_days
    }
  }

  dynamic "lifecycle_rule" {
    for_each = each.value.lifecycle.expire_days == null ? [] : [each.value.lifecycle.expire_days]
    content {
      action {
        type = "Delete"
      }
      condition {
        age        = lifecycle_rule.value
        with_state = "LIVE"
      }
    }
  }

  dynamic "lifecycle_rule" {
    for_each = each.value.lifecycle.noncurrent_expire_days == null ? [] : [each.value.lifecycle.noncurrent_expire_days]
    content {
      action {
        type = "Delete"
      }
      condition {
        days_since_noncurrent_time = lifecycle_rule.value
        with_state                 = "ARCHIVED"
      }
    }
  }

  dynamic "cors" {
    for_each = each.value.cors
    content {
      method          = cors.value.allowed_methods
      origin          = cors.value.allowed_origins
      response_header = concat(cors.value.allowed_headers, cors.value.expose_headers)
      max_age_seconds = cors.value.max_age_seconds
    }
  }
}

resource "google_service_account" "platform_api" {
  count        = length(local.app_access) > 0 ? 1 : 0
  account_id   = "nexgile-${var.env}-api-storage"
  display_name = "nexgile ${var.env}: platform-api storage"
}

resource "google_storage_bucket_iam_member" "platform_api" {
  for_each = local.app_access
  bucket   = google_storage_bucket.this[each.key].name
  role     = "roles/storage.objectAdmin"
  member   = "serviceAccount:${google_service_account.platform_api[0].email}"
}

locals {
  outputs = {
    endpoint              = ""
    public_endpoint       = "https://storage.googleapis.com"
    platform_api_identity = length(local.app_access) > 0 ? google_service_account.platform_api[0].email : ""
  }
}
