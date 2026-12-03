# Tests of the Azure kms folder (OPS-02 M2) on a mocked provider.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id       = "11111111-1111-1111-1111-111111111111"
      subscription_id = "22222222-2222-2222-2222-222222222222"
      object_id       = "33333333-3333-3333-3333-333333333333"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      location = "eastus2"
    }
  }
  mock_resource "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c"
    }
  }
  mock_resource "azurerm_key_vault_key" {
    defaults = {
      versionless_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
    }
  }
}

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_rotated_key_per_purpose_in_a_closed_vault" {
  command = plan
  assert {
    condition     = toset(keys(azurerm_key_vault_key.this)) == toset(["data", "workspace-secrets", "backups"]) && azurerm_key_vault_key.this["workspace-secrets"].name == "nexgile-staging-workspace-secrets"
    error_message = "One key per purpose, named with the contract's alias."
  }
  assert {
    condition     = alltrue([for k in azurerm_key_vault_key.this : one(one(k.rotation_policy).automatic).time_after_creation == "P365D" && one(k.rotation_policy).expire_after == "P395D"])
    error_message = "Keys rotate yearly and expire a month after a missed rotation."
  }
  assert {
    condition     = azurerm_key_vault.this.purge_protection_enabled && azurerm_key_vault.this.soft_delete_retention_days == 30 && azurerm_key_vault.this.rbac_authorization_enabled
    error_message = "The vault keeps deleted keys for the window, cannot be purged early and uses RBAC."
  }
  assert {
    condition     = one(azurerm_key_vault.this.network_acls).default_action == "Deny" && one(azurerm_key_vault.this.network_acls).bypass == "AzureServices"
    error_message = "The vault's firewall admits trusted Azure services only."
  }
  assert {
    condition     = toset(keys(azurerm_role_assignment.deployer)) == toset(["Key Vault Crypto Officer", "Key Vault Secrets Officer"]) && alltrue([for a in azurerm_role_assignment.deployer : a.principal_id == "33333333-3333-3333-3333-333333333333"])
    error_message = "Only the deploying identity manages keys and secrets."
  }
  assert {
    condition     = can(regex("^nxg-staging-kms-[0-9a-f]{5}$", azurerm_key_vault.this.name)) && length(azurerm_key_vault.this.name) <= 24
    error_message = "Vault names are global and at most 24 characters."
  }
}

run "the_deletion_window_is_the_contracts" {
  command = plan
  variables {
    env                  = "production"
    deletion_window_days = 7
  }
  assert {
    condition     = azurerm_key_vault.this.soft_delete_retention_days == 7 && length(azurerm_key_vault.this.name) <= 24
    error_message = "soft_delete_retention_days follows deletion_window_days, and the production name fits."
  }
}

run "rotation_cannot_be_turned_off" {
  command = plan
  variables {
    rotation_enabled = false
  }
  expect_failures = [var.rotation_enabled]
}

run "key_ids_are_versionless" {
  command = apply
  assert {
    condition     = alltrue([for id in values(output.key_ids) : can(regex("^https://[a-z0-9-]+\\.vault\\.azure\\.net/keys/[a-z0-9-]+$", id))]) && length(output.key_ids) == 3
    error_message = "key_ids are versionless Key Vault key ids."
  }
}

run "a_conformance_run_s_vault_has_a_name_of_its_own" {
  command = plan
  variables {
    env                  = "confab12cd"
    deletion_window_days = 7
  }

  assert {
    condition     = startswith(azurerm_key_vault.this.name, "nxg-confab12cd-kms-") && length(azurerm_key_vault.this.name) <= 24
    error_message = "Each OPS-17 conformance run's vault has a new name, at most 24 characters (conf<run> is no longer than production)."
  }
  assert {
    condition     = azurerm_key_vault.this.purge_protection_enabled && azurerm_key_vault.this.soft_delete_retention_days == 7 && azurerm_key_vault.this.tags["nexgile:env"] == "conformance"
    error_message = "Purge protection stays on; a conformance run's deleted vault is purged by Azure after the shortest retention."
  }
}
