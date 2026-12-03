# Contract tests of the ci-access module (OPS-02 M1): no cloud account needed.

variables {
  env                = "staging"
  github_environment = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "staging_role_trusts_only_staging_jobs_of_this_repository" {
  command = plan

  assert {
    condition     = output.oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging"
    error_message = "The role trusts exactly the staging environment of this repository."
  }
  assert {
    condition     = output.oidc_issuer == "https://token.actions.githubusercontent.com" && output.deploy_role_id != "" && output.deploy_principal_id != ""
    error_message = "GitHub Actions is the issuer; every output present."
  }
  assert {
    condition     = output.launch_status_oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-launch-status"
    error_message = "The launch-status role trusts exactly the staging-launch-status environment of this repository (OPS-10)."
  }
  assert {
    condition     = output.launch_status_role_id != "" && output.launch_status_role_id != output.deploy_role_id && output.launch_status_oidc_subject != output.oidc_subject
    error_message = "The launch-status role is its own role, trusted by its own environment, never the deploy role (OPS-10)."
  }
}

run "production_role_trusts_only_production_jobs" {
  command = plan
  variables {
    env                = "production"
    github_environment = "production"
  }

  assert {
    condition     = output.oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production"
    error_message = "The production role trusts only production jobs."
  }
  assert {
    condition     = output.launch_status_oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production-launch-status"
    error_message = "The production launch-status role trusts only the production-launch-status environment (OPS-10)."
  }
}

run "staging_role_for_production_jobs_is_refused" {
  command = plan
  variables {
    github_environment = "production"
  }
  expect_failures = [var.github_environment]
}

run "wildcard_repository_is_refused" {
  command = plan
  variables {
    repository = "Nexgile-Technologies-Pvt-Ltd/*"
  }
  expect_failures = [var.repository]
}

run "ops_env_is_refused" {
  command = plan
  variables {
    env                = "ops"
    github_environment = "ops"
  }
  expect_failures = [var.env]
}

run "long_session_is_refused" {
  command = plan
  variables {
    max_session_seconds = 86400
  }
  expect_failures = [var.max_session_seconds]
}
