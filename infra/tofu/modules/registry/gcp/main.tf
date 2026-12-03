# Google Cloud implementation of the registry module (OPS-02 M2): one Artifact
# Registry Docker repository per image in the environment's region, with
# immutable tags, vulnerability scanning on push (Artifact Analysis) and the
# environment's key. Untagged images are cleaned up after 14 days.

data "google_client_config" "current" {}

locals {
  region = data.google_client_config.current.region
  labels = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
}

resource "google_project_service" "scanning" {
  service            = "containerscanning.googleapis.com"
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "this" {
  for_each      = toset(var.repositories)
  repository_id = "nexgile-${var.env}-${each.key}"
  location      = local.region
  format        = "DOCKER"
  description   = "nexgile ${var.env}: ${each.key}"
  kms_key_name  = var.kms_key_id
  labels        = local.labels

  docker_config {
    immutable_tags = var.immutable_tags
  }

  vulnerability_scanning_config {
    enablement_config = var.scan_on_push ? "INHERITED" : "DISABLED"
  }

  cleanup_policies {
    id     = "delete-untagged-after-14-days"
    action = "DELETE"
    condition {
      tag_state  = "UNTAGGED"
      older_than = "1209600s"
    }
  }

  depends_on = [google_project_service.scanning]
}

locals {
  outputs = {
    repository_urls = { for r in var.repositories : r => "${local.region}-docker.pkg.dev/${data.google_client_config.current.project}/${google_artifact_registry_repository.this[r].repository_id}" }
  }
}
