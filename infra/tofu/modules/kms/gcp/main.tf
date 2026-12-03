# Google Cloud implementation of the kms module (OPS-02 M2): a key ring in the
# environment's region and one Cloud KMS key per purpose, rotated every 90 days
# (the contract asks for at least yearly; the IaC scan, trivy GCP-0065, for 90),
# destroyed only after the deletion window. Cloud KMS has no aliases, so the key
# name is the contract's alias (nexgile-<env>-<purpose>). Cloud Storage's
# service agent may use each key (the buckets' CMEK, object-storage/gcp).

data "google_client_config" "current" {}
data "google_storage_project_service_account" "gcs" {}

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

# Granted here, once per key, rather than per bucket in object-storage: buckets
# share keys, and on an environment's first apply the key ids do not exist yet,
# so the buckets could not tell which grants they need at plan.
resource "google_kms_crypto_key_iam_member" "gcs_agent" {
  for_each      = toset(var.purposes)
  crypto_key_id = google_kms_crypto_key.this[each.key].id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:${data.google_storage_project_service_account.gcs.email_address}"
}

locals {
  outputs = {
    # Through the grant, so a bucket is made only once its key may be used.
    key_ids = { for p in var.purposes : p => google_kms_crypto_key_iam_member.gcs_agent[p].crypto_key_id }
  }
}
