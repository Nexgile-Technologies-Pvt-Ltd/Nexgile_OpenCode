# Tests of the Oracle Cloud ci-access folder (OPS-02 M4, option 1 of #416) on a
# mocked provider.
#
# The exchange runs evaluate requests against the trust as applied, the way
# Oracle documents a token exchange (POST <domain>/oauth2/v1/token, JWT to
# UPST): the caller must be one of the trust's OAuth clients; it must send a
# subject token, signed with a key the trust holds (its public key endpoint's,
# or an uploaded certificate's), from the trust's issuer, whose client claim
# is among the trust's client claim values; then the first impersonation rule
# matching the token names the user, and no match refuses the exchange. A rule
# is `<claim> eq <value>` (equal, where * matches anything) or
# `<claim> co <value>` (contains). A request is {client, key, claims}: key is
# "github" for a token GitHub signed (its keys are at the JWKS endpoint), "own"
# for one the caller signed, and claims is null when no token is sent. The
# matching expression is written out in each run, since a test file has no
# functions; each request must match no rule, or exactly one.

mock_provider "oci" {
  mock_resource "oci_identity_domains_identity_propagation_trust" {
    defaults = {
      id = "trust-id"
      # Applied without a certificate, the domain keeps none. Should the folder
      # ever set one, OpenTofu refuses this default and every run fails.
      public_certificate = ""
    }
  }
  mock_resource "oci_identity_policy" {
    defaults = {
      id = "ocid1.policy.oc1..aaaaaaaapolicy"
    }
  }
}

override_resource {
  target = oci_identity_domains_user.this["deploy"]
  values = {
    id   = "deploy-user-id"
    ocid = "ocid1.user.oc1..aaaaaaaadeployuser"
  }
}

override_resource {
  target = oci_identity_domains_user.this["launch-status"]
  values = {
    id   = "launch-status-user-id"
    ocid = "ocid1.user.oc1..aaaaaaaalaunchstatususer"
  }
}

override_resource {
  target = oci_identity_domains_group.this["deploy"]
  values = {
    id   = "deploy-group-id"
    ocid = "ocid1.group.oc1..aaaaaaaadeploygroup"
  }
}

override_resource {
  target = oci_identity_domains_group.this["launch-status"]
  values = {
    id   = "launch-status-group-id"
    ocid = "ocid1.group.oc1..aaaaaaaalaunchstatusgroup"
  }
}

variables {
  env                = "staging"
  github_environment = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
  oci = {
    tenancy_id     = "ocid1.tenancy.oc1..aaaaaaaatenancy"
    compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging"
    region         = "us-ashburn-1"
  }
  oci_token_exchange = {
    identity_domain_url = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com:443"
    client_id           = "0123456789abcdef0123456789abcdef"
  }
}

run "the_trust_takes_only_githubs_tokens_for_this_domain_from_the_one_application" {
  command = apply
  assert {
    condition     = oci_identity_domains_identity_propagation_trust.github.type == "JWT" && oci_identity_domains_identity_propagation_trust.github.issuer == "https://token.actions.githubusercontent.com" && oci_identity_domains_identity_propagation_trust.github.active
    error_message = "A JWT trust of GitHub Actions' issuer, active."
  }
  assert {
    condition     = oci_identity_domains_identity_propagation_trust.github.public_key_endpoint == "https://token.actions.githubusercontent.com/.well-known/jwks" && oci_identity_domains_identity_propagation_trust.github.public_certificate == ""
    error_message = "Tokens are checked against GitHub's published keys only: no uploaded certificate another key could sign for."
  }
  assert {
    condition     = oci_identity_domains_identity_propagation_trust.github.oauth_clients == toset(["0123456789abcdef0123456789abcdef"])
    error_message = "Only the confidential application a person created may call the exchange."
  }
  assert {
    condition     = oci_identity_domains_identity_propagation_trust.github.client_claim_name == "aud" && oci_identity_domains_identity_propagation_trust.github.client_claim_values == toset(["https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com"])
    error_message = "A token is taken only when GitHub issued it for this domain (the URL without :443, as the job asks GitHub for it)."
  }
  assert {
    condition     = oci_identity_domains_identity_propagation_trust.github.allow_impersonation && oci_identity_domains_identity_propagation_trust.github.subject_claim_name == "sub"
    error_message = "The session impersonates a service user chosen by the token's sub claim."
  }
  assert {
    condition = (
      length(oci_identity_domains_identity_propagation_trust.github.impersonation_service_users) == 2 &&
      alltrue([for u in oci_identity_domains_identity_propagation_trust.github.impersonation_service_users : can(regex("^sub eq [^* ]+$", u.rule))]) &&
      length(distinct([for u in oci_identity_domains_identity_propagation_trust.github.impersonation_service_users : u.rule])) == 2
    )
    error_message = "Two rules, each `sub eq` one whole subject: no wildcard, no `co`, no two alike."
  }
  assert {
    condition = (
      { for u in oci_identity_domains_identity_propagation_trust.github.impersonation_service_users : u.rule => [u.value, u.ocid] } ==
      {
        "sub eq repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging"               = ["deploy-user-id", "ocid1.user.oc1..aaaaaaaadeployuser"]
        "sub eq repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-launch-status" = ["launch-status-user-id", "ocid1.user.oc1..aaaaaaaalaunchstatususer"]
      }
    )
    error_message = "The staging subject impersonates the deploy user and staging-launch-status the launch-status user, nothing else."
  }
  assert {
    condition     = oci_identity_domains_identity_propagation_trust.github.idcs_endpoint == var.oci_token_exchange.identity_domain_url && oci_identity_domains_identity_propagation_trust.github.name == "nexgile-staging-github"
    error_message = "The trust lives in the environment's identity domain."
  }
}

run "an_exchange_for_a_subject_outside_the_two_environments_is_refused" {
  command = apply
  assert {
    condition = alltrue([
      for r in [
        # GitHub tokens from the one application, for this domain, whose
        # subject is not exactly staging's or staging-launch-status's.
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production-launch-status" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-launch-status-2" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:stag" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:ref:refs/heads/main" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:pull_request" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode-fork:environment:staging" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:someone-else/Nexgile_OpenCode:environment:staging" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging " } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "" } },
        ] : length([
          for u in oci_identity_domains_identity_propagation_trust.github.impersonation_service_users : u.value
          if contains(oci_identity_domains_identity_propagation_trust.github.oauth_clients, r.client) &&
          r.claims != null &&
          ((r.key == "github" && oci_identity_domains_identity_propagation_trust.github.public_key_endpoint == "https://token.actions.githubusercontent.com/.well-known/jwks") || (r.key == "own" && oci_identity_domains_identity_propagation_trust.github.public_certificate != "")) &&
          try(r.claims.iss, "") == oci_identity_domains_identity_propagation_trust.github.issuer &&
          contains(oci_identity_domains_identity_propagation_trust.github.client_claim_values, try(r.claims[oci_identity_domains_identity_propagation_trust.github.client_claim_name], "")) &&
          try(regex("^(\\S+) (eq|co) (.+)$", u.rule)[1] == "co" ? strcontains(r.claims[regex("^(\\S+) (eq|co) (.+)$", u.rule)[0]], regex("^(\\S+) (eq|co) (.+)$", u.rule)[2]) : can(regex("^${replace(replace(regex("^(\\S+) (eq|co) (.+)$", u.rule)[2], "/([.+?^$(){}|\\[\\]\\\\])/", "\\$1"), "*", ".*")}$", r.claims[regex("^(\\S+) (eq|co) (.+)$", u.rule)[0]])), false)
      ]) == 0
    ])
    error_message = "A token whose subject is not exactly one of the two environments' matches no rule: Oracle refuses the exchange."
  }
}

run "an_exchange_with_the_secret_but_no_github_token_is_refused" {
  command = apply
  assert {
    condition = alltrue([
      for r in [
        # The application's id and secret, and no subject token at all.
        { client = "0123456789abcdef0123456789abcdef", key = "", claims = null },
        # The secret, and a token the caller signed itself, with staging's claims.
        { client = "0123456789abcdef0123456789abcdef", key = "own", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging" } },
        # The secret, and another issuer's token with staging's subject.
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://gitlab.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging" } },
        # The secret, and staging's GitHub token minted for another audience (AWS's STS).
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "sts.amazonaws.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging" } },
        # The secret, and staging's GitHub token with no audience.
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging" } },
        # Staging's GitHub token, through another application of the domain.
        { client = "another-application-id", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging" } },
        ] : length([
          for u in oci_identity_domains_identity_propagation_trust.github.impersonation_service_users : u.value
          if contains(oci_identity_domains_identity_propagation_trust.github.oauth_clients, r.client) &&
          r.claims != null &&
          ((r.key == "github" && oci_identity_domains_identity_propagation_trust.github.public_key_endpoint == "https://token.actions.githubusercontent.com/.well-known/jwks") || (r.key == "own" && oci_identity_domains_identity_propagation_trust.github.public_certificate != "")) &&
          try(r.claims.iss, "") == oci_identity_domains_identity_propagation_trust.github.issuer &&
          contains(oci_identity_domains_identity_propagation_trust.github.client_claim_values, try(r.claims[oci_identity_domains_identity_propagation_trust.github.client_claim_name], "")) &&
          try(regex("^(\\S+) (eq|co) (.+)$", u.rule)[1] == "co" ? strcontains(r.claims[regex("^(\\S+) (eq|co) (.+)$", u.rule)[0]], regex("^(\\S+) (eq|co) (.+)$", u.rule)[2]) : can(regex("^${replace(replace(regex("^(\\S+) (eq|co) (.+)$", u.rule)[2], "/([.+?^$(){}|\\[\\]\\\\])/", "\\$1"), "*", ".*")}$", r.claims[regex("^(\\S+) (eq|co) (.+)$", u.rule)[0]])), false)
      ]) == 0
    ])
    error_message = "The application's secret alone gets nothing: without a token GitHub signed, from GitHub's issuer, for this domain, the exchange is refused."
  }
  assert {
    condition = alltrue(flatten([
      for u in oci_identity_domains_user.this : [
        for c in u.urnietfparamsscimschemasoracleidcsextensioncapabilities_user : [
          !c.can_use_api_keys, !c.can_use_auth_tokens, !c.can_use_console_password, !c.can_use_customer_secret_keys,
          !c.can_use_db_credentials, !c.can_use_oauth2client_credentials, !c.can_use_smtp_credentials,
        ]
      ]
    ])) && alltrue([for u in oci_identity_domains_user.this : one(u.urnietfparamsscimschemasoracleidcsextensionuser_user).service_user])
    error_message = "The two users are service users that may hold no credential of their own, so there is nothing else to steal."
  }
}

run "the_environments_own_jobs_get_their_own_user" {
  command = apply
  assert {
    condition = [
      for r in [
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging" } },
        { client = "0123456789abcdef0123456789abcdef", key = "github", claims = { iss = "https://token.actions.githubusercontent.com", aud = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com", sub = "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-launch-status" } },
        ] : [
        for u in oci_identity_domains_identity_propagation_trust.github.impersonation_service_users : u.value
        if contains(oci_identity_domains_identity_propagation_trust.github.oauth_clients, r.client) &&
        r.claims != null &&
        ((r.key == "github" && oci_identity_domains_identity_propagation_trust.github.public_key_endpoint == "https://token.actions.githubusercontent.com/.well-known/jwks") || (r.key == "own" && oci_identity_domains_identity_propagation_trust.github.public_certificate != "")) &&
        try(r.claims.iss, "") == oci_identity_domains_identity_propagation_trust.github.issuer &&
        contains(oci_identity_domains_identity_propagation_trust.github.client_claim_values, try(r.claims[oci_identity_domains_identity_propagation_trust.github.client_claim_name], "")) &&
        try(regex("^(\\S+) (eq|co) (.+)$", u.rule)[1] == "co" ? strcontains(r.claims[regex("^(\\S+) (eq|co) (.+)$", u.rule)[0]], regex("^(\\S+) (eq|co) (.+)$", u.rule)[2]) : can(regex("^${replace(replace(regex("^(\\S+) (eq|co) (.+)$", u.rule)[2], "/([.+?^$(){}|\\[\\]\\\\])/", "\\$1"), "*", ".*")}$", r.claims[regex("^(\\S+) (eq|co) (.+)$", u.rule)[0]])), false)
      ]
    ] == [["deploy-user-id"], ["launch-status-user-id"]]
    error_message = "A staging deploy job becomes the deploy user, a staging-launch-status job the launch-status user, each matching one rule only."
  }
  assert {
    condition = (
      oci_identity_domains_user.this["deploy"].user_name == "nexgile-staging-deploy" &&
      oci_identity_domains_user.this["launch-status"].user_name == "nexgile-staging-launch-status" &&
      [for m in oci_identity_domains_group.this["deploy"].members : m.value] == ["deploy-user-id"] &&
      [for m in oci_identity_domains_group.this["launch-status"].members : m.value] == ["launch-status-user-id"]
    )
    error_message = "Each group holds its one service user."
  }
  assert {
    condition     = output.deploy_role_id == "ocid1.group.oc1..aaaaaaaadeploygroup" && output.deploy_principal_id == output.deploy_role_id && output.launch_status_role_id == "ocid1.group.oc1..aaaaaaaalaunchstatusgroup"
    error_message = "OCI policies name groups, so the role ids are the groups' OCIDs, which cluster/oci's deployer_identities take."
  }
}

run "deploy_and_launch_status_get_only_their_rights_in_the_compartment" {
  command = apply
  assert {
    condition = oci_identity_policy.allow["deploy"].statements == tolist([
      "Allow group id ocid1.group.oc1..aaaaaaaadeploygroup to manage repos in compartment id ocid1.compartment.oc1..aaaaaaaastaging where any {request.permission = 'REPOSITORY_READ', request.permission = 'REPOSITORY_UPDATE'}",
      "Allow group id ocid1.group.oc1..aaaaaaaadeploygroup to read buckets in compartment id ocid1.compartment.oc1..aaaaaaaastaging where any {target.bucket.name = 'nexgile-staging-web-static', target.bucket.name = 'nexgile-staging-web-frames'}",
      "Allow group id ocid1.group.oc1..aaaaaaaadeploygroup to manage objects in compartment id ocid1.compartment.oc1..aaaaaaaastaging where any {target.bucket.name = 'nexgile-staging-web-static', target.bucket.name = 'nexgile-staging-web-frames'}",
    ])
    error_message = "Deploy pushes to the existing repositories and writes the two web buckets' objects, in its own compartment only."
  }
  assert {
    condition     = oci_identity_policy.allow["launch-status"].statements == tolist(["Allow group id ocid1.group.oc1..aaaaaaaalaunchstatusgroup to use clusters in compartment id ocid1.compartment.oc1..aaaaaaaastaging"])
    error_message = "Launch-status may only create a kubeconfig for the cluster; the cluster's RBAC does the rest."
  }
  assert {
    condition     = alltrue([for p in oci_identity_policy.allow : p.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && p.freeform_tags["nexgile_env"] == "staging" && p.freeform_tags["nexgile_service"] == "ci-access"])
    error_message = "The allow policies sit in the environment's compartment, tagged."
  }
}

run "the_deploy_group_is_denied_the_rest_in_the_whole_tenancy" {
  command = apply
  assert {
    condition     = oci_identity_policy.deny.compartment_id == "ocid1.tenancy.oc1..aaaaaaaatenancy" && alltrue([for s in oci_identity_policy.deny.statements : startswith(s, "Deny group id ocid1.group.oc1..aaaaaaaadeploygroup to ") && strcontains(s, " in tenancy")])
    error_message = "The deny policy is the tenancy's, and every statement denies the deploy group across the tenancy."
  }
  assert {
    condition = alltrue([for s in [
      "read secret-bundles in tenancy",
      "manage policies in tenancy",
      "manage groups in tenancy",
      "manage dynamic-groups in tenancy",
      "manage vaults in tenancy",
      "manage keys in tenancy",
      "manage postgres-db-systems in tenancy",
      "manage postgres-backups in tenancy",
      "manage buckets in tenancy where all {request.permission != 'BUCKET_INSPECT', request.permission != 'BUCKET_READ'}",
      "manage repos in tenancy where all {request.permission != 'REPOSITORY_INSPECT', request.permission != 'REPOSITORY_READ', request.permission != 'REPOSITORY_UPDATE'}",
    ] : contains(oci_identity_policy.deny.statements, "Deny group id ocid1.group.oc1..aaaaaaaadeploygroup to ${s}")])
    error_message = "Deploy may not read a secret, change policies or groups, touch a vault or key, the database or its backups, change or delete a bucket, or create or delete a repository."
  }
  assert {
    condition     = length(oci_identity_policy.deny.statements) == 10 && !anytrue([for s in oci_identity_policy.deny.statements : strcontains(s, "launchstatus")])
    error_message = "Only the deploy group is denied; launch-status has no allow beyond its one statement."
  }
}

run "production_trusts_only_production_jobs" {
  command = apply
  variables {
    env                = "production"
    github_environment = "production"
    oci = {
      tenancy_id     = "ocid1.tenancy.oc1..aaaaaaaatenancy"
      compartment_id = "ocid1.compartment.oc1..aaaaaaaaproduction"
      region         = "us-ashburn-1"
    }
  }
  assert {
    condition = toset([for u in oci_identity_domains_identity_propagation_trust.github.impersonation_service_users : u.rule]) == toset([
      "sub eq repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production",
      "sub eq repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production-launch-status",
    ])
    error_message = "Production's trust impersonates only for production's two subjects."
  }
  assert {
    condition     = oci_identity_domains_identity_propagation_trust.github.name == "nexgile-production-github" && oci_identity_policy.deny.name == "nexgile-production-deploy-never" && oci_identity_domains_user.this["deploy"].user_name == "nexgile-production-deploy" && strcontains(oci_identity_policy.allow["deploy"].statements[1], "'nexgile-production-web-static'")
    error_message = "Every name is production's own, so staging's and production's policies never collide in the tenancy."
  }
}

run "a_job_of_another_environment_cannot_get_this_role" {
  command = plan
  variables {
    github_environment = "production"
  }
  expect_failures = [var.github_environment]
}

run "oracle_cloud_needs_the_compartment" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [oci_identity_domains_user.this]
}

run "oracle_cloud_needs_the_token_exchange" {
  command = plan
  variables {
    oci_token_exchange = null
  }
  expect_failures = [oci_identity_domains_user.this]
}

run "a_domain_url_that_is_not_an_identity_domain_is_refused" {
  command = plan
  variables {
    oci_token_exchange = {
      identity_domain_url = "https://idcs-0123456789abcdef.identity.example.com"
      client_id           = "0123456789abcdef0123456789abcdef"
    }
  }
  expect_failures = [var.oci_token_exchange]
}

run "a_client_id_with_a_space_is_refused" {
  command = plan
  variables {
    oci_token_exchange = {
      identity_domain_url = "https://idcs-0123456789abcdef0123456789abcdef.identity.oraclecloud.com"
      client_id           = "0123 4567 89ab cdef"
    }
  }
  expect_failures = [var.oci_token_exchange]
}

# OPS-06: the DR drill role exists on AWS only so far (#580 D).
run "refuses_a_dr_drill_role" {
  command = plan
  variables {
    dr_drill_permissions = [{ sid = "RunDrDrill", actions = ["run"], resources = ["nexgile-staging-dr-drill"] }]
  }
  expect_failures = [terraform_data.dr_drill]
}
