# Azure implementation of the object-storage module (OPS-02 M2), for the
# azure-blob storage driver (PLT-19). Azure keeps versioning, CORS, lifecycle
# rules and the network rules per storage account, so:
#
# The data account holds every bucket but web-static and web-frames, as blob
# containers named as the contract's bucket_names; the azure-blob driver reads
# and writes its one account.
# - Each container has its own encryption scope with its bucket's key, and may
#   not be written with another scope. The account's default key is objects'
#   key.
# - Versioning is on for the account when one of its buckets asks for it. A
#   bucket without versioning (exports) then has its old versions deleted after
#   a day.
# - Blob soft delete is off: the driver deletes every version of a blob, and a
#   delete must be final (`storage.ts check`). Deleted containers are kept 7
#   days, and deletion_protection's lock refuses deleting the account.
# - Lifecycle rules are per container (the prefix "<container>/"). The driver
#   keeps a multipart upload's record under ".uploads/" until it is joined;
#   abort_incomplete_multipart_days deletes what is left there. Uncommitted
#   blocks are dropped by Azure itself after 7 days.
# - CORS is one list for the account's blob service: the rules of objects and
#   exports. A signed PUT carries x-ms-blob-type, which every PUT rule allows.
# - Anonymous access, shared keys, local users, SFTP and TLS below 1.2 are off;
#   every request is signed by Entra (user delegation SAS from browsers).
#   Browsers reach the account through those signed URLs, so its public
#   endpoint stays open: exception row 2 (AZU-0012).
#
# web-static and web-frames are each the static website ($web) of an account of
# their own, since Front Door reads an origin anonymously and Azure has one
# static website per account. Nothing else reaches them: their firewall denies
# every address but allowed_cidrs (the deploy job's, which uploads the build),
# and Front Door (cdn-static-site/azure) reaches the website over Private Link.
# cdn_origins gives it the website's host and the account.
#
# Every account is encrypted with its buckets' keys through one managed
# identity, which gets "Key Vault Crypto Service Encryption User" (wrap and
# unwrap, nothing else) on the environment's vault, which holds them all (the
# kms module makes one vault per environment). A grant per key would need the
# key ids at plan, and they exist only after the kms module's first apply.
#
# platform-api reads and writes objects and exports as its own managed identity
# (bound to its pods by workload identity in the api-service folder): blob read,
# write, delete and delete-version on those two containers alone (a role of this
# module's: Storage Blob Data Owner would also let it change the containers),
# Storage Blob Delegator on the account for the user delegation key, and Reader
# on the account, whose settings `storage.ts check` reads through Resource
# Manager. driver_settings gives the driver the account.

data "azurerm_client_config" "current" {}

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  key_pattern  = "^https://([a-z0-9-]{3,24})\\.vault\\.azure\\.net/keys/([A-Za-z0-9-]+)/?$"
  key_parts    = { for k, b in var.buckets : k => try(regex(local.key_pattern, b.kms_key_id), ["", ""]) }
  site_buckets = { for k, b in var.buckets : k => b if contains(["web-static", "web-frames"], k) }
  data_buckets = { for k, b in var.buckets : k => b if !contains(["web-static", "web-frames"], k) }
  data_account = length(local.data_buckets) > 0
  versioned    = anytrue([for k, b in local.data_buckets : b.versioning])
  app_access   = { for k, b in local.data_buckets : k => b if contains(["objects", "exports"], k) }
  # The data account's default key: objects' key, else its first bucket's.
  account_bucket = contains(keys(local.data_buckets), "objects") ? "objects" : try(sort(keys(local.data_buckets))[0], "")
  vault_name     = local.key_parts[contains(keys(var.buckets), "objects") ? "objects" : sort(keys(var.buckets))[0]][0]
  # Storage account names are global: the prefix and the environment, and five
  # characters of the subscription; a site's account says ws or wf.
  clean   = replace(var.name_prefix, "-", "")
  suffix  = substr(sha1(data.azurerm_client_config.current.subscription_id), 0, 5)
  account = "${substr("${local.clean}${var.env}", 0, 19)}${local.suffix}"
  sites   = { for k, b in local.site_buckets : k => "${substr("${local.clean}${var.env}", 0, 15)}${k == "web-static" ? "ws" : "wf"}${local.suffix}" }
  # A storage firewall takes single addresses without /32, and no /31.
  firewall = flatten([for c in var.allowed_cidrs : endswith(c, "/32") ? [cidrhost(c, 0)] : endswith(c, "/31") ? [cidrhost(c, 0), cidrhost(c, 1)] : [c]])
  cors_rules = flatten([for k, b in local.data_buckets : [for r in b.cors : merge(r, {
    allowed_headers = distinct(concat(length(r.allowed_headers) > 0 ? r.allowed_headers : ["content-type"], contains(r.allowed_methods, "PUT") ? ["x-ms-blob-type"] : []))
    expose_headers  = length(r.expose_headers) > 0 ? r.expose_headers : ["etag"]
  })]])
}

data "azurerm_key_vault" "keys" {
  name                = local.vault_name
  resource_group_name = data.azurerm_resource_group.env.name

  lifecycle {
    precondition {
      condition     = alltrue([for k, p in local.key_parts : p[0] != ""])
      error_message = "On Azure, every bucket's kms_key_id is a versionless Key Vault key id (https://<vault>.vault.azure.net/keys/<name>), as the kms module outputs."
    }
    precondition {
      condition     = alltrue([for k, p in local.key_parts : p[0] == local.vault_name])
      error_message = "On Azure, every bucket's key is in the environment's one Key Vault (the kms module's)."
    }
  }
}

resource "azurerm_user_assigned_identity" "account" {
  name                = "nexgile-${var.env}-storage"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "account_keys" {
  scope                = data.azurerm_key_vault.keys.id
  role_definition_name = "Key Vault Crypto Service Encryption User"
  principal_id         = azurerm_user_assigned_identity.account.principal_id
  principal_type       = "ServicePrincipal"
}

# ── The data account ────────────────────────────────────────────────────────

# Reason: browsers reach the blob endpoint only through signed URLs, as on S3
# and Cloud Storage, and nothing on it is anonymous. Owner: dev170. Exception row: 2.
#trivy:ignore:AZU-0012:exp:2027-03-09
resource "azurerm_storage_account" "this" {
  count               = local.data_account ? 1 : 0
  name                = local.account
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  account_kind        = "StorageV2"
  account_tier        = "Standard"
  # OPS-06 step 5: with replica_region the account is geo-zone-redundant, so
  # Azure copies it to the region's pair (eastus2 to centralus), and the
  # azure-blob driver needs no replica bucket. Azure picks the pair, so
  # replica_region only turns it on; exports, in the same account, is copied too.
  account_replication_type          = var.replica_region != null && contains(keys(var.buckets), "objects") ? "GZRS" : "ZRS"
  min_tls_version                   = "TLS1_2"
  https_traffic_only_enabled        = true
  allow_nested_items_to_be_public   = false
  shared_access_key_enabled         = false
  default_to_oauth_authentication   = true
  cross_tenant_replication_enabled  = false
  infrastructure_encryption_enabled = true
  local_user_enabled                = false
  sftp_enabled                      = false
  tags                              = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.account.id]
  }

  customer_managed_key {
    key_vault_key_id          = var.buckets[local.account_bucket].kms_key_id
    user_assigned_identity_id = azurerm_user_assigned_identity.account.id
  }

  network_rules {
    default_action = "Allow"
    bypass         = ["AzureServices"]
  }

  blob_properties {
    versioning_enabled = local.versioned

    # No delete_retention_policy: blob soft delete stays off.
    container_delete_retention_policy {
      days = 7
    }

    dynamic "cors_rule" {
      for_each = local.cors_rules
      content {
        allowed_methods    = cors_rule.value.allowed_methods
        allowed_origins    = cors_rule.value.allowed_origins
        allowed_headers    = cors_rule.value.allowed_headers
        exposed_headers    = cors_rule.value.expose_headers
        max_age_in_seconds = cors_rule.value.max_age_seconds
      }
    }
  }

  depends_on = [azurerm_role_assignment.account_keys]

  lifecycle {
    precondition {
      condition     = length(local.cors_rules) <= 5
      error_message = "Azure keeps at most 5 CORS rules per storage account, and objects' and exports' rules go on the one account."
    }
  }
}

resource "azurerm_storage_encryption_scope" "this" {
  for_each                           = local.data_buckets
  name                               = replace(each.key, "-", "")
  storage_account_id                 = azurerm_storage_account.this[0].id
  source                             = "Microsoft.KeyVault"
  key_vault_key_id                   = each.value.kms_key_id
  infrastructure_encryption_required = true

  depends_on = [azurerm_role_assignment.account_keys]
}

resource "azurerm_storage_container" "this" {
  for_each                          = local.data_buckets
  name                              = local.bucket_names[each.key]
  storage_account_id                = azurerm_storage_account.this[0].id
  container_access_type             = "private"
  default_encryption_scope          = azurerm_storage_encryption_scope.this[each.key].name
  encryption_scope_override_enabled = false
}

resource "azurerm_storage_management_policy" "this" {
  count              = local.data_account ? 1 : 0
  storage_account_id = azurerm_storage_account.this[0].id

  # What multipart uploads leave under .uploads/ (the driver's upload records).
  dynamic "rule" {
    for_each = local.data_buckets
    content {
      name    = "${replace(rule.key, "-", "")}uploads"
      enabled = true
      filters {
        blob_types   = ["blockBlob"]
        prefix_match = ["${local.bucket_names[rule.key]}/.uploads/"]
      }
      actions {
        base_blob {
          delete_after_days_since_modification_greater_than = rule.value.lifecycle.abort_incomplete_multipart_days
        }
      }
    }
  }

  # The bucket's own expiry, and its old versions'.
  dynamic "rule" {
    for_each = { for k, b in local.data_buckets : k => b if b.lifecycle.expire_days != null || b.lifecycle.noncurrent_expire_days != null || (local.versioned && !b.versioning) }
    content {
      name    = replace(rule.key, "-", "")
      enabled = true
      filters {
        blob_types   = ["blockBlob"]
        prefix_match = ["${local.bucket_names[rule.key]}/"]
      }
      actions {
        dynamic "base_blob" {
          for_each = rule.value.lifecycle.expire_days == null ? [] : [rule.value.lifecycle.expire_days]
          content {
            delete_after_days_since_modification_greater_than = base_blob.value
          }
        }
        dynamic "version" {
          for_each = rule.value.versioning ? (rule.value.lifecycle.noncurrent_expire_days == null ? [] : [rule.value.lifecycle.noncurrent_expire_days]) : (local.versioned ? [1] : [])
          content {
            delete_after_days_since_creation = version.value
          }
        }
      }
    }
  }
}

resource "azurerm_management_lock" "account" {
  count      = local.data_account && var.deletion_protection && !local.conformance ? 1 : 0
  name       = "nexgile-${var.env}-objects-no-delete"
  scope      = azurerm_storage_account.this[0].id
  lock_level = "CanNotDelete"
  notes      = "deletion_protection: remove this lock on purpose before deleting the account or a container."
}

# ── The sites: web-static and web-frames ────────────────────────────────────

resource "azurerm_storage_account" "site" {
  for_each                          = local.site_buckets
  name                              = local.sites[each.key]
  resource_group_name               = data.azurerm_resource_group.env.name
  location                          = data.azurerm_resource_group.env.location
  account_kind                      = "StorageV2"
  account_tier                      = "Standard"
  account_replication_type          = "ZRS"
  min_tls_version                   = "TLS1_2"
  https_traffic_only_enabled        = true
  allow_nested_items_to_be_public   = false
  shared_access_key_enabled         = false
  default_to_oauth_authentication   = true
  cross_tenant_replication_enabled  = false
  infrastructure_encryption_enabled = true
  local_user_enabled                = false
  sftp_enabled                      = false
  public_network_access             = "Enabled"
  tags                              = merge(local.tags, { "nexgile:bucket" = local.bucket_names[each.key] })

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.account.id]
  }

  customer_managed_key {
    key_vault_key_id          = each.value.kms_key_id
    user_assigned_identity_id = azurerm_user_assigned_identity.account.id
  }

  # Front Door's private endpoint passes the firewall; the internet does not.
  network_rules {
    default_action = "Deny"
    bypass         = ["AzureServices"]
    ip_rules       = local.firewall
  }

  blob_properties {
    versioning_enabled = each.value.versioning

    container_delete_retention_policy {
      days = 7
    }
  }

  depends_on = [azurerm_role_assignment.account_keys]
}

resource "azurerm_storage_account_static_website" "site" {
  for_each           = local.site_buckets
  storage_account_id = azurerm_storage_account.site[each.key].id
  index_document     = "index.html"
}

resource "azurerm_storage_management_policy" "site" {
  for_each           = local.site_buckets
  storage_account_id = azurerm_storage_account.site[each.key].id

  rule {
    name    = "uploads"
    enabled = true
    filters {
      blob_types   = ["blockBlob"]
      prefix_match = ["$web/.uploads/"]
    }
    actions {
      base_blob {
        delete_after_days_since_modification_greater_than = each.value.lifecycle.abort_incomplete_multipart_days
      }
    }
  }

  dynamic "rule" {
    for_each = each.value.lifecycle.expire_days != null || each.value.lifecycle.noncurrent_expire_days != null ? [each.value.lifecycle] : []
    content {
      name    = "site"
      enabled = true
      filters {
        blob_types   = ["blockBlob"]
        prefix_match = ["$web/"]
      }
      actions {
        dynamic "base_blob" {
          for_each = rule.value.expire_days == null ? [] : [rule.value.expire_days]
          content {
            delete_after_days_since_modification_greater_than = base_blob.value
          }
        }
        dynamic "version" {
          for_each = rule.value.noncurrent_expire_days == null ? [] : [rule.value.noncurrent_expire_days]
          content {
            delete_after_days_since_creation = version.value
          }
        }
      }
    }
  }
}

resource "azurerm_management_lock" "site" {
  for_each   = var.deletion_protection && !local.conformance ? local.site_buckets : {}
  name       = "nexgile-${var.env}-${each.key}-no-delete"
  scope      = azurerm_storage_account.site[each.key].id
  lock_level = "CanNotDelete"
  notes      = "deletion_protection: remove this lock on purpose before deleting the account."
}

# ── platform-api ────────────────────────────────────────────────────────────

resource "azurerm_user_assigned_identity" "platform_api" {
  count               = length(local.app_access) > 0 ? 1 : 0
  name                = "nexgile-${var.env}-api-storage"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = data.azurerm_resource_group.env.location
  tags                = local.tags
}

# Storage Blob Data Contributor's blob actions plus deleting a previous version,
# which the driver does on every delete (Contributor may not, and Owner also
# manages the containers).
resource "azurerm_role_definition" "object_data" {
  count             = length(local.app_access) > 0 ? 1 : 0
  name              = "nexgile-${var.env}-object-data"
  scope             = data.azurerm_resource_group.env.id
  description       = "nexgile ${var.env}: what platform-api's azure-blob driver does in its containers (OPS-02 object-storage)."
  assignable_scopes = [data.azurerm_resource_group.env.id]

  permissions {
    actions = []
    data_actions = [
      "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read",
      "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/write",
      "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/delete",
      "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/deleteBlobVersion/action",
    ]
  }
}

resource "azurerm_role_assignment" "platform_api" {
  for_each           = local.app_access
  scope              = azurerm_storage_container.this[each.key].id
  role_definition_id = azurerm_role_definition.object_data[0].role_definition_resource_id
  principal_id       = azurerm_user_assigned_identity.platform_api[0].principal_id
  principal_type     = "ServicePrincipal"
}

resource "azurerm_role_assignment" "platform_api_account" {
  # Storage Blob Delegator: the user delegation key signed URLs are made with.
  # Reader: the account's settings, which `storage.ts check` reads.
  for_each             = length(local.app_access) > 0 ? toset(["Storage Blob Delegator", "Reader"]) : toset([])
  scope                = azurerm_storage_account.this[0].id
  role_definition_name = each.key
  principal_id         = azurerm_user_assigned_identity.platform_api[0].principal_id
  principal_type       = "ServicePrincipal"
}

locals {
  outputs = {
    # The driver's default: https://<OBJECT_STORAGE_AZURE_ACCOUNT>.blob.core.windows.net.
    endpoint        = ""
    public_endpoint = local.data_account ? trimsuffix(azurerm_storage_account.this[0].primary_blob_endpoint, "/") : ""
    # A managed identity's resource id, which api-service/azure binds to the pods.
    platform_api_identity  = length(local.app_access) > 0 ? azurerm_user_assigned_identity.platform_api[0].id : ""
    platform_api_principal = length(local.app_access) > 0 ? azurerm_user_assigned_identity.platform_api[0].principal_id : ""
    driver_settings = length(local.app_access) > 0 ? {
      OBJECT_STORAGE_AZURE_ACCOUNT     = azurerm_storage_account.this[0].name
      OBJECT_STORAGE_AZURE_RESOURCE_ID = azurerm_storage_account.this[0].id
    } : {}
    cdn_origins = { for k, a in azurerm_storage_account.site : k => {
      host                   = a.primary_web_host
      private_link_target_id = a.id
    } }
    # Geo-zone-redundant storage keeps the second copy itself (above).
    replica = null
  }
}
