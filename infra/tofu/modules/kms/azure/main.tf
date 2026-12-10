# Azure implementation of the kms module (OPS-02 M2): one Key Vault per
# environment, in the environment's resource group (nexgile-<env>), holding one
# RSA key per purpose. The vault uses Azure RBAC, keeps deleted keys for the
# deletion window, cannot be purged early (purge protection), and its firewall
# lets in trusted Azure services (AKS's KMS), the private subnets in subnet_ids
# (through network/azure's service endpoint, so AKS can mount secrets in pods)
# and the addresses in allowed_cidrs (the deploy job's own: creating keys and
# secret entries are calls to the vault itself). Keys rotate yearly and expire
# 30 days after that, so a stuck rotation is noticed. Key Vault names are
# global, so the vault's name ends with five characters derived from the
# subscription; key names are the contract's aliases.

data "azurerm_client_config" "current" {}

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

resource "azurerm_key_vault" "this" {
  name                          = "nxg-${var.env}-kms-${substr(sha1(data.azurerm_client_config.current.subscription_id), 0, 5)}"
  resource_group_name           = data.azurerm_resource_group.env.name
  location                      = data.azurerm_resource_group.env.location
  tenant_id                     = data.azurerm_client_config.current.tenant_id
  sku_name                      = "premium"
  rbac_authorization_enabled    = true
  purge_protection_enabled      = true
  soft_delete_retention_days    = var.deletion_window_days
  public_network_access_enabled = true
  tags                          = local.tags

  network_acls {
    default_action = "Deny"
    bypass         = "AzureServices"
    # Key Vault keeps a single address without its /32, so it goes in that way
    # and the next plan finds nothing to change.
    ip_rules                   = [for c in var.allowed_cidrs : trimsuffix(c, "/32")]
    virtual_network_subnet_ids = var.subnet_ids
  }

  lifecycle {
    precondition {
      condition     = alltrue([for s in var.subnet_ids : can(regex("^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Network/virtualNetworks/[^/]+/subnets/[^/]+$", s))])
      error_message = "On Azure, subnet_ids are the network module's private subnet ids (/subscriptions/.../virtualNetworks/<network>/subnets/<name>), which have Key Vault's service endpoint."
    }
  }
}

# The identity that applies this folder manages the keys, and the secrets the
# secrets and postgres folders keep in this vault; nobody else gets a role on
# the whole vault. Services get "Key Vault Crypto Service Encryption User" on the
# one key they use, and readers "Key Vault Secrets User" on one secret, in the
# module that creates them. Those modules take a key id, so they wait for these.
resource "azurerm_role_assignment" "deployer" {
  for_each             = toset(["Key Vault Crypto Officer", "Key Vault Secrets Officer"])
  scope                = azurerm_key_vault.this.id
  role_definition_name = each.key
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_key_vault_key" "this" {
  for_each     = toset(var.purposes)
  name         = local.key_aliases[each.key]
  key_vault_id = azurerm_key_vault.this.id
  key_type     = "RSA-HSM"
  key_size     = 3072
  key_opts     = ["wrapKey", "unwrapKey", "encrypt", "decrypt"]
  tags         = merge(local.tags, { "nexgile:purpose" = each.key })

  rotation_policy {
    expire_after         = "P395D"
    notify_before_expiry = "P30D"
    automatic {
      time_after_creation = var.rotation_enabled ? "P365D" : null
    }
  }

  depends_on = [azurerm_role_assignment.deployer]
}

locals {
  outputs = {
    # Versionless, so storage, registry and the database follow each rotation.
    key_ids         = { for p in var.purposes : p => azurerm_key_vault_key.this[p].versionless_id }
    replica_key_ids = {}
  }
}

# OPS-06's copies of the keys in a replica_region come with this cloud's
# conformance account (#580 D); until then a replica_region is refused rather
# than ignored.
resource "terraform_data" "replica_region" {
  count = var.replica_region == null ? 0 : 1
  input = var.replica_region

  lifecycle {
    precondition {
      condition     = var.replica_region == null
      error_message = "replica_region is not supported on Azure yet: copies of the keys in another region come with its conformance account (OPS-06, #580 D)."
    }
  }
}
