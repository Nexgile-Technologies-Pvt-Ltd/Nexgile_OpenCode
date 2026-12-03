# Tests of the Azure registry folder (OPS-02 M2) on a mocked provider.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      subscription_id = "22222222-2222-2222-2222-222222222222"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      location = "eastus2"
    }
  }
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c"
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-registry"
      principal_id = "55555555-5555-5555-5555-555555555555"
      client_id    = "66666666-6666-6666-6666-666666666666"
    }
  }
  mock_resource "azurerm_container_registry" {
    defaults = {
      login_server = "nexgilestaginga1b2c.azurecr.io"
    }
  }
}

variables {
  env        = "staging"
  kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_registry_is_private_encrypted_and_scanned" {
  command = plan
  assert {
    condition     = azurerm_container_registry.this.sku == "Premium" && !azurerm_container_registry.this.admin_enabled && !azurerm_container_registry.this.anonymous_pull_enabled && azurerm_container_registry.this.retention_policy_in_days == 14
    error_message = "Premium, no admin user, no anonymous pulls, untagged manifests kept 14 days."
  }
  assert {
    condition     = azurerm_container_registry.this.data_endpoint_enabled
    error_message = "Layers come from the registry's own data endpoint, so pools admit the registry and not all of Azure Storage."
  }
  assert {
    condition     = one(azurerm_container_registry.this.encryption).key_vault_key_id == var.kms_key_id
    error_message = "Images are encrypted with the environment's key."
  }
  assert {
    condition     = azurerm_role_assignment.registry_key.scope == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c/keys/nexgile-staging-data" && azurerm_role_assignment.registry_key.role_definition_name == "Key Vault Crypto Service Encryption User"
    error_message = "The registry's identity may use that one key and nothing else."
  }
  assert {
    condition     = azurerm_security_center_subscription_pricing.containers.tier == "Standard" && azurerm_security_center_subscription_pricing.containers.resource_type == "Containers"
    error_message = "Defender for Containers scans pushed images."
  }
  assert {
    condition     = can(regex("^nexgilestaging[0-9a-f]{5}$", azurerm_container_registry.this.name))
    error_message = "Registry names are global and alphanumeric."
  }
}

run "mutable_tags_are_refused" {
  command = plan
  variables {
    immutable_tags = false
  }
  expect_failures = [var.immutable_tags]
}

run "a_key_id_from_another_cloud_is_refused" {
  command = plan
  variables {
    kms_key_id = "projects/p/locations/us/keyRings/r/cryptoKeys/k"
  }
  expect_failures = [data.azurerm_key_vault.key]
}

run "urls_are_login_server_and_repository" {
  command = apply
  assert {
    condition     = output.repository_urls == { "platform-api" = "nexgilestaginga1b2c.azurecr.io/platform-api", "cloud-runner" = "nexgilestaginga1b2c.azurecr.io/cloud-runner" }
    error_message = "repository_urls are <login server>/<repository>."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
