# Azure implementation of the postgres module (OPS-02 M2): Azure Database for
# PostgreSQL flexible server 16, reachable only through a private endpoint in the
# first private subnet (public access off), encrypted with the data key through
# its own managed identity, TLS 1.2 or later required, point-in-time recovery,
# a zone-redundant standby when ha is set, and a delete lock when
# deletion_protection is set. The migrations' citext extension and pgvector
# (search by meaning) are allowed in azure.extensions
# (infra/db/bootstrap-roles.sql creates them).
#
# Who may connect: allowed_from lists application security groups (Azure's
# security groups); the private tier's network security group gets one inbound
# and one outbound rule from them to the endpoint's group on port 5432, and
# nothing else is opened (the network folder denies the rest).
#
# Admin password: generated as an ephemeral value, written to the server and to
# the Key Vault secret admin_secret_ref (in the data key's vault) as write-only
# attributes, so it never reaches OpenTofu's state.
#
# Storage: Azure offers fixed sizes, so storage_gb is rounded up to the next one
# (32 GiB, 64 GiB, ...). max_storage_gb turns on storage auto-grow; Azure grows
# to the next size and has no upper limit to set.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  key_parts     = try(regex("^https://([a-z0-9-]{3,24})\\.vault\\.azure\\.net/keys/([A-Za-z0-9-]+)/?$", var.kms_key_id), ["", ""])
  vnet_id       = try(regex("^(/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft.Network/virtualNetworks/[^/]+)/subnets/[^/]+$", var.subnet_ids[0])[0], "")
  asg_pattern   = "^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft.Network/applicationSecurityGroups/[^/]+$"
  storage_sizes = [32768, 65536, 131072, 262144, 524288, 1048576, 2097152, 4193280, 8388608, 16777216, 33553408]
  storage_mb    = try(min([for s in local.storage_sizes : s if s >= var.storage_gb * 1024]...), 33553408)
  admin_login   = "nexgile_admin"
}

data "azurerm_key_vault" "key" {
  name                = local.key_parts[0]
  resource_group_name = data.azurerm_resource_group.env.name

  lifecycle {
    precondition {
      condition     = local.key_parts[0] != ""
      error_message = "On Azure, kms_key_id is a versionless Key Vault key id (https://<vault>.vault.azure.net/keys/<name>), as the kms module outputs."
    }
  }
}

resource "azurerm_user_assigned_identity" "server" {
  name                = "${local.identifier}-key"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "server_key" {
  scope                = "${data.azurerm_key_vault.key.id}/keys/${local.key_parts[1]}"
  role_definition_name = "Key Vault Crypto Service Encryption User"
  principal_id         = azurerm_user_assigned_identity.server.principal_id
  principal_type       = "ServicePrincipal"
}

ephemeral "random_password" "admin" {
  length           = 40
  special          = true
  override_special = "-_.~"
}

resource "azurerm_postgresql_flexible_server" "this" {
  name                          = local.identifier
  resource_group_name           = data.azurerm_resource_group.env.name
  location                      = data.azurerm_resource_group.env.location
  version                       = var.engine_version
  sku_name                      = var.instance_size
  storage_mb                    = local.storage_mb
  auto_grow_enabled             = var.max_storage_gb != null
  zone                          = "1"
  public_network_access_enabled = local.publicly_accessible
  # OPS-06: Azure keeps one window for point-in-time restores and its daily
  # backups, so it is the longer of the two (35 days). Geo-redundant backup
  # storage copies them to the region's pair (eastus2 to centralus, the
  # backup_region of docs/cloud/backups.md); Azure chooses the region, so
  # backup_region only turns it on.
  backup_retention_days             = max(var.pitr_retention_days, var.snapshot_retention_days)
  geo_redundant_backup_enabled      = var.backup_region != null
  administrator_login               = local.admin_login
  administrator_password_wo         = ephemeral.random_password.admin.result
  administrator_password_wo_version = 1
  tags                              = local.tags

  authentication {
    password_auth_enabled         = true
    active_directory_auth_enabled = false
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.server.id]
  }

  customer_managed_key {
    key_vault_key_id                  = var.kms_key_id
    primary_user_assigned_identity_id = azurerm_user_assigned_identity.server.id
  }

  dynamic "high_availability" {
    for_each = var.ha ? [1] : []
    content {
      mode                      = "ZoneRedundant"
      standby_availability_zone = "2"
    }
  }

  maintenance_window {
    day_of_week  = 0
    start_hour   = 7
    start_minute = 0
  }

  depends_on = [azurerm_role_assignment.server_key]

  lifecycle {
    precondition {
      condition     = alltrue([for a in var.allowed_from : can(regex(local.asg_pattern, a))])
      error_message = "On Azure, allowed_from lists application security group ids: the database admits those groups, never address ranges."
    }
    precondition {
      condition     = local.vnet_id != "" && var.storage_gb * 1024 <= 33553408
      error_message = "On Azure, subnet_ids are subnet resource ids of one virtual network (the network module's private_subnet_ids), and storage_gb is at most 32767."
    }
    precondition {
      condition     = var.snapshot_retention_days > 0
      error_message = "On Azure, snapshot_retention_days is at least 7: a flexible server always keeps 7 to 35 days of backups. Only the AWS folder runs without daily snapshots."
    }
  }
}

resource "azurerm_postgresql_flexible_server_configuration" "this" {
  for_each = {
    "azure.extensions"           = "CITEXT,VECTOR"
    "require_secure_transport"   = "on"
    "ssl_min_protocol_version"   = "TLSv1.2"
    "log_checkpoints"            = "on"
    "log_connections"            = "on"
    "log_disconnections"         = "on"
    "log_lock_waits"             = "on"
    "log_temp_files"             = "0"
    "log_min_messages"           = "error"
    "connection_throttle.enable" = "on"
  }
  name      = each.key
  server_id = azurerm_postgresql_flexible_server.this.id
  value     = each.value
}

resource "azurerm_management_lock" "server" {
  count      = var.deletion_protection ? 1 : 0
  name       = "${local.identifier}-no-delete"
  scope      = azurerm_postgresql_flexible_server.this.id
  lock_level = "CanNotDelete"
  notes      = "deletion_protection: remove this lock on purpose before deleting the database."
}

resource "azurerm_application_security_group" "endpoint" {
  name                = "${local.identifier}-endpoint"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  tags                = local.tags
}

resource "azurerm_private_dns_zone" "this" {
  name                = "privatelink.postgres.database.azure.com"
  resource_group_name = data.azurerm_resource_group.env.name
  tags                = local.tags
}

resource "azurerm_private_dns_zone_virtual_network_link" "this" {
  name                 = "${local.identifier}-dns"
  private_dns_zone_id  = azurerm_private_dns_zone.this.id
  virtual_network_id   = local.vnet_id
  registration_enabled = false
  tags                 = local.tags
}

resource "azurerm_private_endpoint" "this" {
  name                = "${local.identifier}-endpoint"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  subnet_id           = var.subnet_ids[0]
  tags                = local.tags

  private_service_connection {
    name                           = "${local.identifier}-endpoint"
    private_connection_resource_id = azurerm_postgresql_flexible_server.this.id
    subresource_names              = ["postgresqlServer"]
    is_manual_connection           = false
  }

  private_dns_zone_group {
    name                 = "postgres"
    private_dns_zone_ids = [azurerm_private_dns_zone.this.id]
  }
}

resource "azurerm_private_endpoint_application_security_group_association" "this" {
  private_endpoint_id           = azurerm_private_endpoint.this.id
  application_security_group_id = azurerm_application_security_group.endpoint.id
}

resource "azurerm_network_security_rule" "clients" {
  for_each                                   = { inbound = { direction = "Inbound", priority = 200 }, outbound = { direction = "Outbound", priority = 200 } }
  name                                       = "${local.identifier}-${each.key}"
  resource_group_name                        = data.azurerm_resource_group.env.name
  network_security_group_name                = "nexgile-${var.env}-private"
  direction                                  = each.value.direction
  priority                                   = each.value.priority
  access                                     = "Allow"
  protocol                                   = "Tcp"
  source_port_range                          = "*"
  destination_port_range                     = "5432"
  source_application_security_group_ids      = [for a in var.allowed_from : a if can(regex(local.asg_pattern, a))]
  destination_application_security_group_ids = [azurerm_application_security_group.endpoint.id]
}

resource "azurerm_key_vault_secret" "admin" {
  name             = "postgres-admin"
  key_vault_id     = data.azurerm_key_vault.key.id
  value_wo         = ephemeral.random_password.admin.result
  value_wo_version = 1
  content_type     = "password of ${local.admin_login}"
  tags             = merge(local.tags, { "nexgile:path" = "nexgile/${var.env}/POSTGRES_ADMIN" })
}

locals {
  outputs = {
    endpoint         = azurerm_postgresql_flexible_server.this.fqdn
    port             = 5432
    admin_secret_ref = azurerm_key_vault_secret.admin.versionless_id
    # Public root certificates that Azure's PostgreSQL server certificates chain to.
    ca_bundle = file("${path.module}/azure-postgres-ca.crt")
  }
}
