# Tests of the Azure postgres folder (OPS-02 M2) on a mocked provider.

mock_provider "azurerm" {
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
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-postgres-key"
      principal_id = "55555555-5555-5555-5555-555555555555"
    }
  }
  mock_resource "azurerm_postgresql_flexible_server" {
    defaults = {
      id   = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.DBforPostgreSQL/flexibleServers/nexgile-staging-postgres"
      fqdn = "nexgile-staging-postgres.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_application_security_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/applicationSecurityGroups/nexgile-staging-postgres-endpoint"
    }
  }
  mock_resource "azurerm_private_dns_zone" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/privateDnsZones/privatelink.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_private_endpoint" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/privateEndpoints/nexgile-staging-postgres-endpoint"
    }
  }
  mock_resource "azurerm_key_vault_secret" {
    defaults = {
      versionless_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/postgres-admin"
    }
  }
}

variables {
  env           = "staging"
  instance_size = "GP_Standard_D2ds_v5"
  storage_gb    = 50
  kms_key_id    = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
  subnet_ids = [
    "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-eastus2-1",
    "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-eastus2-2",
  ]
  allowed_from  = ["/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/applicationSecurityGroups/nexgile-staging-api"]
  backup_region = "centralus"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "private_encrypted_and_recoverable" {
  command = plan
  assert {
    condition     = !azurerm_postgresql_flexible_server.this.public_network_access_enabled && azurerm_postgresql_flexible_server.this.version == "16" && azurerm_postgresql_flexible_server.this.name == "nexgile-staging-postgres"
    error_message = "PostgreSQL 16, named by the contract, with public access off."
  }
  assert {
    condition     = one(azurerm_postgresql_flexible_server.this.customer_managed_key).key_vault_key_id == var.kms_key_id && azurerm_role_assignment.server_key.scope == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c/keys/nexgile-staging-data"
    error_message = "Storage and backups use the data key, and the server's identity may use that key alone."
  }
  assert {
    condition     = azurerm_postgresql_flexible_server.this.backup_retention_days == 35 && length(azurerm_postgresql_flexible_server.this.high_availability) == 0 && azurerm_postgresql_flexible_server.this.storage_mb == 65536
    error_message = "Staging keeps 35 days of backups and point-in-time recovery (OPS-06), has no standby, and 50 GB rounds up to 64 GiB."
  }
  assert {
    condition     = azurerm_postgresql_flexible_server_configuration.this["azure.extensions"].value == "CITEXT,VECTOR" && azurerm_postgresql_flexible_server_configuration.this["require_secure_transport"].value == "on" && azurerm_postgresql_flexible_server_configuration.this["ssl_min_protocol_version"].value == "TLSv1.2"
    error_message = "citext and pgvector are allowed, and only TLS 1.2 or later connects."
  }
  assert {
    condition     = azurerm_postgresql_flexible_server.this.administrator_password == null && azurerm_postgresql_flexible_server.this.administrator_password_wo == null && azurerm_key_vault_secret.admin.value == null
    error_message = "The admin password is write-only: never in the plan or state."
  }
  assert {
    condition     = length(azurerm_management_lock.server) == 1
    error_message = "deletion_protection locks the server."
  }
}

run "only_the_allowed_groups_reach_the_endpoint" {
  command = plan
  assert {
    condition     = azurerm_private_endpoint.this.subnet_id == var.subnet_ids[0] && tolist(one(azurerm_private_endpoint.this.private_service_connection).subresource_names) == tolist(["postgresqlServer"])
    error_message = "The server is reached through a private endpoint in the first private subnet."
  }
  assert {
    condition     = alltrue([for r in azurerm_network_security_rule.clients : r.access == "Allow" && r.destination_port_range == "5432" && r.source_application_security_group_ids == toset(var.allowed_from) && r.network_security_group_name == "nexgile-staging-private"])
    error_message = "Only allowed_from's groups get a rule, on 5432, in the private tier."
  }
  assert {
    condition     = azurerm_private_dns_zone_virtual_network_link.this.virtual_network_id == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging"
    error_message = "The private DNS zone resolves inside the environment's network."
  }
}

run "an_address_range_is_refused" {
  command = plan
  variables {
    allowed_from = ["10.20.0.0/16"]
  }
  expect_failures = [azurerm_postgresql_flexible_server.this]
}

run "the_internet_is_refused_by_the_contract" {
  command = plan
  variables {
    allowed_from = ["0.0.0.0/0"]
  }
  expect_failures = [var.allowed_from]
}

run "production_has_a_zone_redundant_standby" {
  command = plan
  variables {
    env                 = "production"
    ha                  = true
    instance_size       = "GP_Standard_D4ds_v5"
    storage_gb          = 100
    deletion_protection = true
  }
  assert {
    condition     = one(azurerm_postgresql_flexible_server.this.high_availability).mode == "ZoneRedundant" && azurerm_postgresql_flexible_server.this.backup_retention_days == 35 && azurerm_postgresql_flexible_server.this.storage_mb == 131072
    error_message = "Production has a standby in another zone and 35 days of recovery."
  }
}

run "outputs_after_apply" {
  command = apply
  assert {
    condition     = output.endpoint == "nexgile-staging-postgres.postgres.database.azure.com" && output.port == 5432 && output.admin_secret_ref == "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/postgres-admin" && !output.publicly_accessible
    error_message = "endpoint is the server's name, resolved privately; admin_secret_ref is the secret's id."
  }
  assert {
    condition     = length(regexall("BEGIN CERTIFICATE", output.ca_bundle)) == 2
    error_message = "ca_bundle holds Azure's two root certificates."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

# OPS-06 step 3 (docs/cloud/backups.md)
run "backups_kept_35_days_in_geo_redundant_storage" {
  command = plan
  assert {
    condition     = azurerm_postgresql_flexible_server.this.backup_retention_days == 35 && azurerm_postgresql_flexible_server.this.geo_redundant_backup_enabled
    error_message = "35 days of backups and point-in-time restores, copied to the paired region."
  }
}

# Only the AWS folder takes snapshot_retention_days = 0 (staging without
# backups, Aryan 2026-12-16): Azure keeps its daily backups.
run "daily_snapshots_cannot_be_turned_off_here" {
  command = plan
  variables {
    backup_region           = null
    snapshot_retention_days = 0
  }
  expect_failures = [azurerm_postgresql_flexible_server.this]
}
