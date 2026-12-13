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
  assert {
    condition     = output.drift_oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-drift" && output.drift_role_id != output.deploy_role_id
    error_message = "The drift role trusts exactly the staging-drift environment of this repository and is never the deploy role (OPS-03)."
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

run "oracle_clouds_token_exchange_takes_an_identity_domain_and_a_client_id" {
  command = plan
  variables {
    oci_token_exchange = {
      identity_domain_url = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com:443"
      client_id           = "0123456789abcdef0123456789abcdef"
    }
  }
  assert {
    condition     = output.oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging"
    error_message = "The token exchange changes nothing the contract trusts."
  }
}

run "a_token_exchange_domain_outside_oracle_cloud_is_refused" {
  command = plan
  variables {
    oci_token_exchange = {
      identity_domain_url = "https://idcs-0123456789abcdef.identity.oraclecloud.com.example.net"
      client_id           = "0123456789abcdef0123456789abcdef"
    }
  }
  expect_failures = [var.oci_token_exchange]
}

run "a_token_exchange_over_plain_http_is_refused" {
  command = plan
  variables {
    oci_token_exchange = {
      identity_domain_url = "http://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com"
      client_id           = "0123456789abcdef0123456789abcdef"
    }
  }
  expect_failures = [var.oci_token_exchange]
}

run "a_token_exchange_without_a_client_id_is_refused" {
  command = plan
  variables {
    oci_token_exchange = {
      identity_domain_url = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com"
      client_id           = ""
    }
  }
  expect_failures = [var.oci_token_exchange]
}

# OPS-06: the staging DR drill workflow's own role.
run "staging_dr_drill_role_trusts_only_the_dr_drill_environment" {
  command = plan
  variables {
    dr_drill_permissions = [{ sid = "RunDrDrill", actions = ["ecs:RunTask"], resources = ["stub-job:nexgile-staging-dr-drill"] }]
  }
  assert {
    condition     = output.dr_drill_oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-dr-drill" && output.dr_drill_role_id != ""
    error_message = "The DR drill role trusts exactly the staging-dr-drill environment of this repository."
  }
  assert {
    condition     = output.dr_drill_role_id != output.deploy_role_id && output.dr_drill_role_id != output.launch_status_role_id
    error_message = "The DR drill role is its own role, never the deploy or launch-status role."
  }
}

run "no_dr_drill_role_by_default" {
  command = plan
  assert {
    condition     = output.dr_drill_role_id == ""
    error_message = "Without dr_drill_permissions there is no DR drill role."
  }
}

run "production_dr_drill_role_is_refused" {
  command = plan
  variables {
    env                  = "production"
    github_environment   = "production"
    dr_drill_permissions = [{ sid = "RunDrDrill", actions = ["ecs:RunTask"], resources = ["stub-job:nexgile-production-dr-drill"] }]
  }
  expect_failures = [var.dr_drill_permissions]
}

run "dr_drill_wildcard_is_refused" {
  command = plan
  variables {
    dr_drill_permissions = [{ sid = "All", actions = ["ecs:*", "*"], resources = ["*"] }]
  }
  expect_failures = [var.dr_drill_permissions]
}
