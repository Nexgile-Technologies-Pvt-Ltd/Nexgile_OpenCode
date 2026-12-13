# Azure implementation of the ci-access module (OPS-02 M4): GitHub Actions gets
# a managed identity through workload identity federation, never a stored
# secret. The deploy identity's federated credential trusts exactly
# repo:<owner>/<name>:environment:<env>, so a staging job can never get the
# production identity; OPS-10's launch-status identity trusts only
# <env>-launch-status. deploy_role_id and launch_status_role_id are the
# identities' client ids, which azure/login takes; deploy_principal_id is the
# deploy identity's object id, which role assignments (cluster/azure) take.
#
# Rights, each on one resource of the environment (named as the registry,
# object-storage and dns-tls folders name them):
# - deploy: AcrPush on the registry (push and pull, but not lock, unlock or
#   delete), Storage Blob Data Contributor on web-static's website ($web of
#   its own account; the job uploads the build from the address it applied
#   the environment with, which that account's firewall admits), and a
#   custom role on the resource group that may only purge Front Door endpoints
#   and fetch the cluster's user credentials;
# - launch-status: a custom role that may only fetch the cluster's user
#   credentials (reading the task's pod log is the cluster's own RBAC).
# Azure RBAC grants and has no deny statement a subscription can write, so what
# AWS denies explicitly (reading a secret's value, changing role assignments,
# deleting a key, the database or a container) is simply never granted: neither
# identity holds a built-in Owner, Contributor or administrator role, and the
# custom roles name their actions exactly. Token lifetime is Azure's own, so
# max_session_seconds has no setting here.

data "azurerm_client_config" "current" {}

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  rg_id    = data.azurerm_resource_group.env.id
  suffix   = substr(sha1(data.azurerm_client_config.current.subscription_id), 0, 5)
  registry = "${local.rg_id}/providers/Microsoft.ContainerRegistry/registries/nexgile${var.env}${local.suffix}"
  web      = "${local.rg_id}/providers/Microsoft.Storage/storageAccounts/${substr("nexgile${var.env}", 0, 15)}ws${local.suffix}/blobServices/default/containers/$web"
  cluster_actions = [
    "Microsoft.ContainerService/managedClusters/read",
    "Microsoft.ContainerService/managedClusters/listClusterUserCredential/action",
  ]
  identities = {
    deploy        = local.oidc_subject
    launch-status = local.launch_status_oidc_subject
  }
}

resource "azurerm_user_assigned_identity" "this" {
  for_each            = local.identities
  name                = "nexgile-${var.env}-${each.key}"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  tags                = local.tags
}

resource "azurerm_federated_identity_credential" "github" {
  for_each                  = local.identities
  name                      = "github-${var.github_environment}"
  user_assigned_identity_id = azurerm_user_assigned_identity.this[each.key].id
  issuer                    = local.oidc_issuer
  subject                   = each.value
  audience                  = ["api://AzureADTokenExchange"]
}

resource "azurerm_role_definition" "this" {
  for_each = {
    deploy        = concat(["Microsoft.Cdn/profiles/read", "Microsoft.Cdn/profiles/afdEndpoints/read", "Microsoft.Cdn/profiles/afdEndpoints/purge/action"], local.cluster_actions)
    launch-status = local.cluster_actions
  }
  name              = "nexgile-${var.env}-${each.key}"
  scope             = local.rg_id
  description       = "nexgile ${var.env}: what a GitHub Actions ${each.key} job may do (OPS-02 ci-access)."
  assignable_scopes = [local.rg_id]

  permissions {
    actions = each.value
  }
}

resource "azurerm_role_assignment" "custom" {
  for_each           = azurerm_role_definition.this
  scope              = local.rg_id
  role_definition_id = each.value.role_definition_resource_id
  principal_id       = azurerm_user_assigned_identity.this[each.key].principal_id
  principal_type     = "ServicePrincipal"
}

resource "azurerm_role_assignment" "deploy" {
  for_each = {
    "AcrPush"                       = local.registry
    "Storage Blob Data Contributor" = local.web
  }
  scope                = each.value
  role_definition_name = each.key
  principal_id         = azurerm_user_assigned_identity.this["deploy"].principal_id
  principal_type       = "ServicePrincipal"
}

locals {
  outputs = {
    deploy_role_id        = azurerm_user_assigned_identity.this["deploy"].client_id
    deploy_principal_id   = azurerm_user_assigned_identity.this["deploy"].principal_id
    launch_status_role_id = azurerm_user_assigned_identity.this["launch-status"].client_id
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
