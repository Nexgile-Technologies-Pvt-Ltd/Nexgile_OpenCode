# Azure implementation of the registry module (OPS-02 M2): one Premium Azure
# Container Registry per environment, encrypted with the environment's key
# through its own managed identity, with the admin user and anonymous pulls off,
# untagged manifests deleted after 14 days, and Microsoft Defender for
# Containers scanning every pushed image (a subscription setting: one
# subscription per environment). Repositories appear on first push, so
# repository_urls are <login server>/<repository>.
#
# Azure Container Registry has no registry-wide setting that stops a tag being
# pushed again. What holds instead: every deploy pins images by digest
# (api-service's image, runner-hosts' image_repository), so a re-pushed tag
# changes nothing that runs, and the push identity (ci-access) cannot lock or
# unlock tags.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

data "azurerm_client_config" "current" {}

locals {
  key = try(regex("^https://([a-z0-9-]{3,24})\\.vault\\.azure\\.net/keys/([A-Za-z0-9-]+)/?$", var.kms_key_id), ["", ""])
}

data "azurerm_key_vault" "key" {
  name                = local.key[0]
  resource_group_name = data.azurerm_resource_group.env.name

  lifecycle {
    precondition {
      condition     = local.key[0] != ""
      error_message = "On Azure, kms_key_id is a versionless Key Vault key id (https://<vault>.vault.azure.net/keys/<name>), as the kms module outputs."
    }
  }
}

resource "azurerm_user_assigned_identity" "registry" {
  name                = "nexgile-${var.env}-registry"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "registry_key" {
  scope                = "${data.azurerm_key_vault.key.id}/keys/${local.key[1]}"
  role_definition_name = "Key Vault Crypto Service Encryption User"
  principal_id         = azurerm_user_assigned_identity.registry.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_security_center_subscription_pricing" "containers" {
  tier          = var.scan_on_push ? "Standard" : "Free"
  resource_type = "Containers"
}

resource "azurerm_container_registry" "this" {
  name                          = "nexgile${var.env}${substr(sha1(data.azurerm_client_config.current.subscription_id), 0, 5)}"
  resource_group_name           = data.azurerm_resource_group.env.name
  location                      = data.azurerm_resource_group.env.location
  sku                           = "Premium"
  admin_enabled                 = false
  anonymous_pull_enabled        = false
  export_policy_enabled         = false
  public_network_access_enabled = true
  # Layers come from the registry's own host (<name>.<region>.data.azurecr.io)
  # rather than Azure Storage's shared hosts, so the pools' way out to the
  # registry need not open all of Azure Storage.
  data_endpoint_enabled    = true
  retention_policy_in_days = 14
  tags                     = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.registry.id]
  }

  encryption = [{
    key_vault_key_id   = var.kms_key_id
    identity_client_id = azurerm_user_assigned_identity.registry.client_id
  }]

  depends_on = [azurerm_role_assignment.registry_key]
}

locals {
  outputs = {
    repository_urls = { for r in var.repositories : r => "${azurerm_container_registry.this.login_server}/${r}" }
  }
}
