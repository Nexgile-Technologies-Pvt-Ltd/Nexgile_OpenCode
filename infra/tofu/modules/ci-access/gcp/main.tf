# Google Cloud implementation of the ci-access module (OPS-02 M4): GitHub Actions
# gets a service account through Workload Identity Federation, never a key. The
# pool's provider accepts only this repository's two subjects, and each service
# account trusts exactly its own: repo:<owner>/<name>:environment:<env> for the
# deploy account, <env>-launch-status for OPS-10's. A deny policy on the project
# keeps from the deploy account what a deploy never needs: reading a secret's
# value, changing IAM, destroying a key, deleting the database or a bucket.

data "google_client_config" "current" {}
data "google_project" "current" {}

locals {
  project = data.google_client_config.current.project
  pool_id = "nexgile-${var.env}-github"
}

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = local.pool_id
  display_name              = "nexgile ${var.env}: GitHub Actions"
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub Actions"
  attribute_mapping = {
    "google.subject" = "assertion.sub"
  }
  attribute_condition = "assertion.sub == '${local.oidc_subject}' || assertion.sub == '${local.launch_status_oidc_subject}'"
  oidc {
    issuer_uri = local.oidc_issuer
  }
}

resource "google_service_account" "deploy" {
  account_id   = "nexgile-${var.env}-deploy"
  display_name = "nexgile ${var.env}: deploy (GitHub Actions)"
}

resource "google_service_account" "launch_status" {
  account_id   = "nexgile-${var.env}-launch-status"
  display_name = "nexgile ${var.env}: launch status (GitHub Actions)"
}

resource "google_service_account_iam_member" "deploy_federation" {
  service_account_id = google_service_account.deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/subject/${local.oidc_subject}"
}

resource "google_service_account_iam_member" "launch_status_federation" {
  service_account_id = google_service_account.launch_status.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/subject/${local.launch_status_oidc_subject}"
}

# What a deploy does: push images, update the web build, invalidate the CDN,
# reach the environment's cluster. OPS-10's account only reaches the cluster and
# reads the task's logs.
resource "google_project_iam_member" "deploy" {
  for_each = toset(["roles/artifactregistry.writer", "roles/container.developer", "roles/compute.loadBalancerAdmin"])
  project  = local.project
  role     = each.key
  member   = "serviceAccount:${google_service_account.deploy.email}"
}

resource "google_storage_bucket_iam_member" "deploy_web" {
  for_each = toset(["web-static", "web-frames"])
  bucket   = "nexgile-${var.env}-${each.key}"
  role     = "roles/storage.objectAdmin"
  member   = "serviceAccount:${google_service_account.deploy.email}"
}

resource "google_project_iam_member" "launch_status" {
  for_each = toset(["roles/container.viewer", "roles/logging.viewer"])
  project  = local.project
  role     = each.key
  member   = "serviceAccount:${google_service_account.launch_status.email}"
}

resource "google_iam_deny_policy" "deploy" {
  parent       = urlencode("cloudresourcemanager.googleapis.com/projects/${data.google_project.current.number}")
  name         = "nexgile-${var.env}-deploy-never"
  display_name = "What the deploy account may never do"
  rules {
    deny_rule {
      denied_principals = ["principal://iam.googleapis.com/projects/-/serviceAccounts/${google_service_account.deploy.unique_id}"]
      denied_permissions = [
        "secretmanager.googleapis.com/versions.access",
        "iam.googleapis.com/roles.update",
        "iam.googleapis.com/serviceAccounts.setIamPolicy",
        "cloudresourcemanager.googleapis.com/projects.setIamPolicy",
        "cloudkms.googleapis.com/cryptoKeyVersions.destroy",
        "cloudsql.googleapis.com/instances.delete",
        "storage.googleapis.com/buckets.delete",
        "storage.googleapis.com/buckets.setIamPolicy",
      ]
    }
  }
}

locals {
  outputs = {
    deploy_role_id        = google_service_account.deploy.email
    deploy_principal_id   = google_service_account.deploy.email
    launch_status_role_id = google_service_account.launch_status.email
    dr_drill_role_id      = ""
    # OPS-03's drift role exists on AWS only: the nightly drift job plans
    # staging and production, which run on AWS (D2).
    drift_role_id = ""
  }
}

# OPS-06's DR drill role exists on AWS only: the drill restores through the
# AWS adapter (infra/dr/providers/aws.ts). This cloud's is tracked on #580 D.
resource "terraform_data" "dr_drill" {
  count = local.dr_drill ? 1 : 0
  lifecycle {
    precondition {
      condition     = !local.dr_drill
      error_message = "dr_drill_permissions: the DR drill role exists on AWS only so far (#580 D); leave it empty on this cloud."
    }
  }
}
