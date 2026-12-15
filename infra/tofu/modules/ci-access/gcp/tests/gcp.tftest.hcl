# Tests of the Google Cloud ci-access folder (OPS-02 M4) on a mocked provider.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      project = "nexgile-staging"
      region  = "us-central1"
    }
  }
  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
  mock_resource "google_iam_workload_identity_pool" {
    defaults = {
      name = "projects/123456789012/locations/global/workloadIdentityPools/nexgile-staging-github"
    }
  }
  mock_resource "google_service_account" {
    defaults = {
      email     = "nexgile-staging-deploy@nexgile-staging.iam.gserviceaccount.com"
      name      = "projects/nexgile-staging/serviceAccounts/nexgile-staging-deploy@nexgile-staging.iam.gserviceaccount.com"
      unique_id = "100000000000000000001"
    }
  }
}

variables {
  env                = "staging"
  github_environment = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_pool_accepts_only_this_environments_subjects" {
  command = plan
  assert {
    condition     = google_iam_workload_identity_pool_provider.github.oidc[0].issuer_uri == "https://token.actions.githubusercontent.com"
    error_message = "GitHub's OIDC issuer."
  }
  assert {
    condition     = strcontains(google_iam_workload_identity_pool_provider.github.attribute_condition, "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging'") && strcontains(google_iam_workload_identity_pool_provider.github.attribute_condition, "environment:staging-launch-status'")
    error_message = "Only the deploy and launch-status subjects of this environment get a token."
  }
}

run "each_account_trusts_exactly_its_subject_and_deploy_is_denied_the_rest" {
  command = apply
  assert {
    condition     = endswith(google_service_account_iam_member.deploy_federation.member, "/subject/repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging")
    error_message = "The deploy account trusts exactly the staging subject."
  }
  assert {
    condition     = endswith(google_service_account_iam_member.launch_status_federation.member, "/subject/repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-launch-status")
    error_message = "The launch-status account trusts only staging-launch-status."
  }
  assert {
    condition     = alltrue([for p in ["secretmanager.googleapis.com/versions.access", "cloudkms.googleapis.com/cryptoKeyVersions.destroy", "cloudsql.googleapis.com/instances.delete", "storage.googleapis.com/buckets.delete"] : contains(one(google_iam_deny_policy.deploy.rules).deny_rule[0].denied_permissions, p)])
    error_message = "The deploy account may not read a secret, destroy a key, or delete the database or a bucket."
  }
  assert {
    condition     = endswith(output.deploy_role_id, ".iam.gserviceaccount.com") && endswith(output.launch_status_role_id, ".iam.gserviceaccount.com")
    error_message = "The role ids are service account emails."
  }
  assert {
    condition     = output.deploy_principal_id == output.deploy_role_id
    error_message = "On Google Cloud the cluster names the deploy account by its email too."
  }
}

run "a_job_of_another_environment_cannot_get_this_role" {
  command = plan
  variables {
    github_environment = "production"
  }
  expect_failures = [var.github_environment]
}

# OPS-06: the DR drill role exists on AWS only so far (#580 D).
run "refuses_a_dr_drill_role" {
  command = plan
  variables {
    dr_drill_permissions = [{ sid = "RunDrDrill", actions = ["run"], resources = ["nexgile-staging-dr-drill"] }]
  }
  expect_failures = [terraform_data.dr_drill]
}
