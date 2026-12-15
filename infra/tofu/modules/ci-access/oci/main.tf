# Oracle Cloud implementation of the ci-access module (OPS-02 M4, option 1 of
# #416): a GitHub Actions job becomes a service user of the environment's
# identity domain through the domain's token exchange (JWT to UPST), and gets
# only that user's groups' rights for the session.
#
# OCI exchanges a GitHub token only for a confidential application of the
# domain, which authenticates with a client id and secret. A person creates
# that application (client-credentials grant, no app roles) and stores its id
# and secret in the GitHub environments <env> and <env>-launch-status. OpenTofu
# never creates it: the provider keeps an application's client_secret in state
# unmasked. So this folder takes the client id (var.oci_token_exchange) and
# builds the rest:
# - the identity propagation trust: tokens of GitHub's issuer, checked against
#   GitHub's published keys only (no uploaded certificate), whose audience is
#   this domain, exchanged only for that application;
# - two service users, nexgile-<env>-deploy and nexgile-<env>-launch-status,
#   each impersonated only for its exact subject (Oracle stops at the first
#   matching rule, and refuses the exchange when none matches; every rule here
#   is `sub eq` one whole subject, with no wildcard). The users hold no
#   credential of their own and may never get one;
# - a group per user, since OCI policies name groups, never users. So the
#   contract's role ids are the groups' OCIDs, and deploy_principal_id, which
#   the cluster's access rules take, is the deploy group's OCID as well;
# - the groups' rights in the environment's compartment: deploy pushes to the
#   existing image repositories (Oracle's REPOSITORY_READ and
#   REPOSITORY_UPDATE, never creating or deleting one) and writes the web-static
#   and web-frames buckets' objects; cluster/oci gives it `use clusters` through
#   deployer_identities. Launch-status may only create a kubeconfig for the
#   cluster (`use clusters`); starting the task and reading its output are the
#   cluster's RBAC (step 8's access module). cdn-static-site has no OCI folder
#   yet; a right to refresh its cache joins here with it;
# - a deny policy in the tenancy for the deploy group, as AWS's explicit deny:
#   reading a secret's value, changing policies or groups, any vault or key,
#   the database and its backups, a bucket beyond reading it, and creating or
#   deleting an image repository. Object Storage and the cluster use the data
#   key as themselves, so the deploy group never needs a key. OCI refuses a
#   deny statement until a default administrator has turned deny policies on
#   for the tenancy (once, and it cannot be turned off): a step on #580.
#
# The exchange sets the session token's lifetime, so max_session_seconds has no
# setting here.

locals {
  # Empty without the inputs, so the preconditions are what report them.
  compartment = try(var.oci.compartment_id, "")
  tenancy     = try(var.oci.tenancy_id, "")
  domain      = try(var.oci_token_exchange.identity_domain_url, "")
  client_id   = try(var.oci_token_exchange.client_id, "")
  # The audience a job asks GitHub for: the domain's URL without the port, as
  # scripts/ci/cloud-conformance.ts asks for OPS-17's runs.
  audience = trimsuffix(local.domain, ":443")
  freeform = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }

  identities = {
    deploy        = local.oidc_subject
    launch-status = local.launch_status_oidc_subject
  }

  web_buckets = "any {${join(", ", [for b in ["web-static", "web-frames"] : "target.bucket.name = 'nexgile-${var.env}-${b}'"])}}"
  deploy      = "group id ${oci_identity_domains_group.this["deploy"].ocid}"
  statements = {
    deploy = [
      "Allow ${local.deploy} to manage repos in compartment id ${local.compartment} where any {request.permission = 'REPOSITORY_READ', request.permission = 'REPOSITORY_UPDATE'}",
      "Allow ${local.deploy} to read buckets in compartment id ${local.compartment} where ${local.web_buckets}",
      "Allow ${local.deploy} to manage objects in compartment id ${local.compartment} where ${local.web_buckets}",
    ]
    launch-status = [
      "Allow group id ${oci_identity_domains_group.this["launch-status"].ocid} to use clusters in compartment id ${local.compartment}",
    ]
  }
  denied = [
    "Deny ${local.deploy} to read secret-bundles in tenancy",
    "Deny ${local.deploy} to manage policies in tenancy",
    "Deny ${local.deploy} to manage groups in tenancy",
    "Deny ${local.deploy} to manage dynamic-groups in tenancy",
    "Deny ${local.deploy} to manage vaults in tenancy",
    "Deny ${local.deploy} to manage keys in tenancy",
    "Deny ${local.deploy} to manage postgres-db-systems in tenancy",
    "Deny ${local.deploy} to manage postgres-backups in tenancy",
    "Deny ${local.deploy} to manage buckets in tenancy where all {request.permission != 'BUCKET_INSPECT', request.permission != 'BUCKET_READ'}",
    "Deny ${local.deploy} to manage repos in tenancy where all {request.permission != 'REPOSITORY_INSPECT', request.permission != 'REPOSITORY_READ', request.permission != 'REPOSITORY_UPDATE'}",
  ]
}

resource "oci_identity_domains_user" "this" {
  for_each      = local.identities
  idcs_endpoint = local.domain
  schemas       = ["urn:ietf:params:scim:schemas:core:2.0:User"]
  user_name     = "nexgile-${var.env}-${each.key}"
  display_name  = "nexgile ${var.env}: ${each.key} (GitHub Actions)"
  description   = "Impersonated only by GitHub Actions jobs whose subject is ${each.value} (ci-access, OPS-02)."

  name {
    family_name = "nexgile-${var.env}-${each.key}"
  }

  urnietfparamsscimschemasoracleidcsextensionuser_user {
    service_user = true
  }

  # A service user has no password; these keep anyone from giving it any other
  # credential, so the token exchange stays the only way to act as it.
  urnietfparamsscimschemasoracleidcsextensioncapabilities_user {
    can_use_api_keys                 = false
    can_use_auth_tokens              = false
    can_use_console_password         = false
    can_use_customer_secret_keys     = false
    can_use_db_credentials           = false
    can_use_oauth2client_credentials = false
    can_use_smtp_credentials         = false
  }

  urnietfparamsscimschemasoracleidcsextension_oci_tags {
    dynamic "freeform_tags" {
      for_each = local.freeform
      content {
        key   = freeform_tags.key
        value = freeform_tags.value
      }
    }
  }

  lifecycle {
    precondition {
      condition     = var.oci != null && var.oci_token_exchange != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region) and oci_token_exchange (the identity domain's URL and its confidential application's client id)."
    }
  }
}

resource "oci_identity_domains_group" "this" {
  for_each      = local.identities
  idcs_endpoint = local.domain
  schemas       = ["urn:ietf:params:scim:schemas:core:2.0:Group"]
  display_name  = "nexgile-${var.env}-${each.key}"

  members {
    type  = "User"
    value = oci_identity_domains_user.this[each.key].id
  }

  urnietfparamsscimschemasoracleidcsextension_oci_tags {
    dynamic "freeform_tags" {
      for_each = local.freeform
      content {
        key   = freeform_tags.key
        value = freeform_tags.value
      }
    }
  }
}

resource "oci_identity_domains_identity_propagation_trust" "github" {
  idcs_endpoint       = local.domain
  schemas             = ["urn:ietf:params:scim:schemas:oracle:idcs:IdentityPropagationTrust"]
  name                = "nexgile-${var.env}-github"
  description         = "GitHub Actions jobs of ${var.repository} in the environments ${var.github_environment} and ${var.github_environment}-launch-status (ci-access, OPS-02)."
  type                = "JWT"
  issuer              = local.oidc_issuer
  public_key_endpoint = "${local.oidc_issuer}/.well-known/jwks"
  active              = true
  oauth_clients       = [local.client_id]
  # Oracle names `aud` as the claim that says whom a token was issued to.
  client_claim_name   = "aud"
  client_claim_values = [local.audience]
  subject_claim_name  = "sub"
  allow_impersonation = true

  dynamic "impersonation_service_users" {
    for_each = local.identities
    content {
      rule  = "sub eq ${impersonation_service_users.value}"
      value = oci_identity_domains_user.this[impersonation_service_users.key].id
      ocid  = oci_identity_domains_user.this[impersonation_service_users.key].ocid
    }
  }

  dynamic "tags" {
    for_each = local.freeform
    content {
      key   = tags.key
      value = tags.value
    }
  }

  lifecycle {
    precondition {
      condition     = alltrue([for s in values(local.identities) : !strcontains(s, "*") && !strcontains(s, " ")])
      error_message = "A subject the trust impersonates for must be one whole subject: no wildcard, no space."
    }
  }
}

resource "oci_identity_policy" "allow" {
  for_each       = local.statements
  compartment_id = local.compartment
  name           = "nexgile-${var.env}-${each.key}"
  description    = "nexgile ${var.env}: what a GitHub Actions ${each.key} job may do (ci-access, OPS-02)."
  statements     = each.value
  freeform_tags  = local.freeform
}

resource "oci_identity_policy" "deny" {
  compartment_id = local.tenancy
  name           = "nexgile-${var.env}-deploy-never"
  description    = "nexgile ${var.env}: what a GitHub Actions deploy job may never do, anywhere in the tenancy (ci-access, OPS-02)."
  statements     = local.denied
  freeform_tags  = local.freeform
}

locals {
  outputs = {
    deploy_role_id        = oci_identity_domains_group.this["deploy"].ocid
    deploy_principal_id   = oci_identity_domains_group.this["deploy"].ocid
    launch_status_role_id = oci_identity_domains_group.this["launch-status"].ocid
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
