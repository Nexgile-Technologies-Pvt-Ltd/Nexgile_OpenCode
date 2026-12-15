# Google Cloud implementation of the secrets module (OPS-02 M2): one Secret
# Manager secret per name, replicated in the environment's region and encrypted
# with the data key. No version is ever created here: a person adds each value,
# so none reaches OpenTofu's state. Google Cloud IAM grants only to named
# members: each secret's readers get secretAccessor on that secret alone, and no
# project-wide accessor role is granted (OPS-05 checks).

data "google_client_config" "current" {}

locals {
  labels = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
  # Keyed by position: on an environment's first apply a reader may not exist
  # yet, and the plan must still know how many grants there are.
  grants = merge([for n, ids in var.readers : { for i, id in ids : "${n} ${i}" => { name = n, member = id } }]...)
}

resource "google_secret_manager_secret" "this" {
  for_each  = toset(var.names)
  secret_id = "nexgile-${var.env}-${each.key}"
  labels    = local.labels
  annotations = {
    path = local.secret_paths[each.key]
  }

  replication {
    user_managed {
      replicas {
        location = data.google_client_config.current.region
        customer_managed_encryption {
          kms_key_name = var.kms_key_id
        }
      }
    }
  }
}

resource "google_secret_manager_secret_iam_member" "readers" {
  for_each  = local.grants
  secret_id = google_secret_manager_secret.this[each.value.name].id
  role      = "roles/secretmanager.secretAccessor"
  member    = each.value.member
}

locals {
  outputs = {
    secret_refs = { for n in var.names : n => google_secret_manager_secret.this[n].id }
  }
}

# OPS-06's copies of the secrets in another region come with this cloud's
# conformance account (#580 D); until then a replica is refused rather than
# ignored.
resource "terraform_data" "replica" {
  count = var.replica == null ? 0 : 1
  input = var.replica.region

  lifecycle {
    precondition {
      condition     = var.replica == null
      error_message = "replica is not supported on Google Cloud yet: copies of the secrets in another region come with its conformance account (OPS-06, #580 D)."
    }
  }
}
