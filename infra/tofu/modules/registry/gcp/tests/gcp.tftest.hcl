# Tests of the Google Cloud registry folder (OPS-02 M2) on a mocked provider.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
}

variables {
  env        = "staging"
  kms_key_id = "projects/nexgile-staging/locations/us-central1/keyRings/nexgile-staging/cryptoKeys/nexgile-staging-data"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "repositories_are_immutable_scanned_and_encrypted" {
  command = plan
  assert {
    condition     = alltrue([for r in google_artifact_registry_repository.this : r.format == "DOCKER" && r.docker_config[0].immutable_tags && r.kms_key_name == var.kms_key_id])
    error_message = "Docker repositories with immutable tags and the environment's key."
  }
  assert {
    condition     = alltrue([for r in google_artifact_registry_repository.this : r.vulnerability_scanning_config[0].enablement_config == "INHERITED"]) && google_project_service.scanning.service == "containerscanning.googleapis.com"
    error_message = "Every push is scanned."
  }
  assert {
    condition     = google_artifact_registry_repository.this["platform-api"].repository_id == "nexgile-staging-platform-api"
    error_message = "Repositories are nexgile-<env>-<image>."
  }
}

run "mutable_tags_are_refused" {
  command = plan
  variables {
    immutable_tags = false
  }
  expect_failures = [var.immutable_tags]
}

run "urls_are_regional_docker_urls" {
  command = apply
  assert {
    condition     = output.repository_urls["platform-api"] == "us-central1-docker.pkg.dev/nexgile-staging/nexgile-staging-platform-api"
    error_message = "repository_urls are <region>-docker.pkg.dev/<project>/<repository>."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
