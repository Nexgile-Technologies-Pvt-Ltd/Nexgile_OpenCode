# Google Cloud implementation of the kms module (OPS-02 M2): a key ring in the
# environment's region and one Cloud KMS key per purpose, rotated every 90 days
# (the contract asks for at least yearly; the IaC scan, trivy GCP-0065, for 90),
# destroyed only after the deletion window. Cloud KMS has no aliases, so the key
# name is the contract's alias (nexgile-<env>-<purpose>).

data "google_client_config" "current" {}

locals {
  labels = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
}

resource "google_kms_key_ring" "this" {
  name     = "nexgile-${var.env}"
  location = data.google_client_config.current.region
}

resource "google_kms_crypto_key" "this" {
  for_each                   = toset(var.purposes)
  name                       = local.key_aliases[each.key]
  key_ring                   = google_kms_key_ring.this.id
  purpose                    = "ENCRYPT_DECRYPT"
  rotation_period            = var.rotation_enabled ? "7776000s" : null
  destroy_scheduled_duration = "${var.deletion_window_days * 86400}s"
  labels                     = merge(local.labels, { "nexgile_purpose" = each.key })
}

locals {
  outputs = {
    key_ids = { for p in var.purposes : p => google_kms_crypto_key.this[p].id }
  }
}
