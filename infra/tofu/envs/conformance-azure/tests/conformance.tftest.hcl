# Tests of envs/conformance-azure (OPS-17 M2) on a mocked Azure provider: no
# subscription. The workflow passes these variables; here they are fixtures.
# Every module waits for the resource group, so the modules' data sources are
# read at apply: runs that look inside a module apply.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id       = "11111111-1111-1111-1111-111111111111"
      subscription_id = "22222222-2222-2222-2222-222222222222"
      object_id       = "33333333-3333-3333-3333-333333333333"
    }
  }
  mock_data "azurerm_subscription" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      location = "eastus2"
    }
  }
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.KeyVault/vaults/nxg-confab12cd-kms-a1b2c"
    }
  }
  mock_data "azurerm_key_vault_key" {
    defaults = {
      id                      = "https://nxg-confab12cd-kms-a1b2c.vault.azure.net/keys/nexgile-confab12cd-data/0123456789abcdef0123456789abcdef"
      version                 = "0123456789abcdef0123456789abcdef"
      resource_versionless_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.KeyVault/vaults/nxg-confab12cd-kms-a1b2c/keys/nexgile-confab12cd-data"
    }
  }
  mock_data "azurerm_subnet" {
    defaults = {
      address_prefixes = ["10.40.0.0/20"]
    }
  }
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd"
    }
  }
  mock_resource "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.KeyVault/vaults/nxg-confab12cd-kms-a1b2c"
    }
  }
  mock_resource "azurerm_key_vault_key" {
    defaults = {
      versionless_id = "https://nxg-confab12cd-kms-a1b2c.vault.azure.net/keys/nexgile-confab12cd-data"
    }
  }
  mock_resource "azurerm_key_vault_secret" {
    defaults = {
      resource_versionless_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.KeyVault/vaults/nxg-confab12cd-kms-a1b2c/secrets/database-url"
      versionless_id          = "https://nxg-confab12cd-kms-a1b2c.vault.azure.net/secrets/database-url"
    }
  }
  mock_resource "azurerm_public_ip" {
    defaults = {
      id         = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/publicIPAddresses/nat"
      ip_address = "198.51.100.40"
    }
  }
  mock_resource "azurerm_virtual_network" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/virtualNetworks/nexgile-confab12cd"
    }
  }
  mock_resource "azurerm_subnet" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/virtualNetworks/nexgile-confab12cd/subnets/mock"
    }
  }
  mock_resource "azurerm_network_security_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/networkSecurityGroups/mock"
    }
  }
  mock_resource "azurerm_nat_gateway" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/natGateways/mock"
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.ManagedIdentity/userAssignedIdentities/mock"
      principal_id = "55555555-5555-5555-5555-555555555555"
      client_id    = "66666666-6666-6666-6666-666666666666"
    }
  }
  mock_resource "azurerm_application_security_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/applicationSecurityGroups/mock"
    }
  }
  mock_resource "azurerm_container_registry" {
    defaults = {
      login_server = "nexgileconfab12cda1b2c.azurecr.io"
    }
  }
  mock_resource "azurerm_postgresql_flexible_server" {
    defaults = {
      id   = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.DBforPostgreSQL/flexibleServers/nexgile-confab12cd-postgres"
      fqdn = "nexgile-confab12cd-postgres.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_private_dns_zone" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/privateDnsZones/privatelink.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_private_endpoint" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/privateEndpoints/nexgile-confab12cd-postgres-endpoint"
    }
  }
  mock_resource "azurerm_disk_encryption_set" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Compute/diskEncryptionSets/nexgile-confab12cd-aks-nodes"
    }
  }
  mock_resource "azurerm_kubernetes_cluster" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.ContainerService/managedClusters/nexgile-confab12cd"
      kube_config = [{
        host                   = "https://nexgile-confab12cd-1a2b3c4d.hcp.eastus2.azmk8s.io:443"
        cluster_ca_certificate = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t"
        client_certificate     = ""
        client_key             = ""
        password               = ""
        username               = "clusterUser_nexgile-confab12cd_nexgile-confab12cd"
      }]
    }
  }
}

# The mock gives every instance the same id; the cluster and the database need
# two distinct private subnets of one network.
override_resource {
  target = module.network.azurerm_subnet.private[0]
  values = {
    id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/virtualNetworks/nexgile-confab12cd/subnets/nexgile-confab12cd-private-eastus2-1"
  }
}

override_resource {
  target = module.network.azurerm_subnet.private[1]
  values = {
    id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/virtualNetworks/nexgile-confab12cd/subnets/nexgile-confab12cd-private-eastus2-2"
  }
}

override_resource {
  target = azurerm_application_security_group.platform_api
  values = {
    id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/applicationSecurityGroups/nexgile-confab12cd-platform-api"
  }
}

variables {
  run                = "ab12cd"
  expires_at         = "2026-12-04T09:00:00Z"
  subscription_id    = "22222222-2222-2222-2222-222222222222"
  admin_identities   = ["aaaaaaaa-0000-4000-8000-000000000001"]
  deployer_cidrs     = ["203.0.113.7/32"]
  monthly_budget_usd = 300
  alert_recipients   = ["ops@example.invalid"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "every_name_is_the_run_s_own" {
  command = apply

  assert {
    condition     = output.env == "confab12cd" && output.resource_group == "nexgile-confab12cd" && azurerm_resource_group.env.location == "eastus2"
    error_message = "env is conf<run>, and the run's resource group is nexgile-<env>, which every Azure folder works in."
  }
  assert {
    condition     = output.cluster.id == "nexgile-confab12cd" && module.postgres.identifier == "nexgile-confab12cd-postgres"
    error_message = "The run's cluster and database carry its env."
  }
  assert {
    condition     = length(module.secrets.secret_paths) == 10 && azurerm_user_assigned_identity.platform_api.name == "nexgile-confab12cd-platform-api"
    error_message = "The run holds staging's ten secrets, and platform-api's stand-in identity carries its env."
  }
}

run "every_resource_says_conformance_and_when_it_expires" {
  command = plan

  assert {
    condition = alltrue([for t in [module.kms.tags, module.network.tags, module.registry.tags, module.secrets.tags, module.postgres.tags, module.cluster.tags, module.budgets.tags, azurerm_resource_group.env.tags, azurerm_user_assigned_identity.platform_api.tags, azurerm_application_security_group.platform_api.tags] : (
      t["nexgile:env"] == "conformance" && t["nexgile:expires"] == "2026-12-04T09:00:00Z" && t["nexgile:owner"] == "platform"
    )])
    error_message = "Every resource, the resource group and the stand-ins included, says nexgile:env = conformance and nexgile:expires, which the clean-up job reads."
  }
}

run "the_database_is_private_and_platform_api_has_an_identity" {
  command = apply

  assert {
    condition     = !module.postgres.publicly_accessible && output.postgres.endpoint == "nexgile-confab12cd-postgres.postgres.database.azure.com" && output.postgres.publicly_accessible == false
    error_message = "The run's database answers only through its private endpoint."
  }
  assert {
    condition     = output.platform_api_identity == "66666666-6666-6666-6666-666666666666"
    error_message = "The suites read the client id platform-api's pods would use."
  }
}

run "the_workflow_s_own_address_is_accepted" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.7/32"]
  }
}

run "a_range_wider_than_one_address_is_refused" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.0/24"]
  }
  expect_failures = [var.api_allowed_cidrs]
}

run "the_vault_admits_one_address_the_job_s" {
  command = plan
  variables {
    deployer_cidrs = ["203.0.113.0/24"]
  }
  expect_failures = [var.deployer_cidrs]
}

run "the_vault_needs_the_job_s_address" {
  command = plan
  variables {
    deployer_cidrs = []
  }
  expect_failures = [var.deployer_cidrs]
}

run "a_subscription_that_is_not_a_guid_is_refused" {
  command = plan
  variables {
    subscription_id = "nexgile-conformance"
  }
  expect_failures = [var.subscription_id]
}

run "another_cloud_is_refused" {
  command = plan
  variables {
    cloud = "aws"
  }
  expect_failures = [var.cloud]
}

run "a_run_that_is_not_lowercase_letters_and_digits_is_refused" {
  command = plan
  variables {
    run = "AB-12"
  }
  expect_failures = [var.run]
}

run "an_expiry_that_is_not_rfc_3339_utc_is_refused" {
  command = plan
  variables {
    expires_at = "2026-12-04 09:00"
  }
  expect_failures = [var.expires_at]
}
