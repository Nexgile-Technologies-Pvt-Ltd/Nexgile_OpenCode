# Tests of the Azure object-storage folder (OPS-02 M2) on a mocked provider: no
# account. The buckets are staging's, as in the contract test; what the
# azure-blob driver's `storage.ts check` reads (bucket-check-azure.ts) is
# checked setting by setting, and the sites Front Door reads.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      subscription_id = "22222222-2222-2222-2222-222222222222"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging"
      location = "eastus2"
    }
  }
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c"
    }
  }
  mock_resource "azurerm_storage_account" {
    defaults = {
      id                    = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Storage/storageAccounts/nexgilestaginga1b2c"
      primary_blob_endpoint = "https://nexgilestaginga1b2c.blob.core.windows.net/"
      primary_web_host      = "nexgilestaginga1b2c.z13.web.core.windows.net"
    }
  }
  mock_resource "azurerm_storage_container" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Storage/storageAccounts/nexgilestaginga1b2c/blobServices/default/containers/nexgile-staging-objects"
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-api-storage"
      principal_id = "55555555-5555-5555-5555-555555555555"
      client_id    = "66666666-6666-6666-6666-666666666666"
    }
  }
  mock_resource "azurerm_role_definition" {
    defaults = {
      role_definition_resource_id = "/subscriptions/22222222-2222-2222-2222-222222222222/providers/Microsoft.Authorization/roleDefinitions/77777777-7777-7777-7777-777777777777"
    }
  }
}

variables {
  env = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
  buckets = {
    objects = {
      versioning = true
      kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
      lifecycle  = { noncurrent_expire_days = 35 }
      cors       = [{ allowed_methods = ["PUT"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    exports = {
      versioning = false
      kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
      lifecycle  = { expire_days = 8 }
      cors       = [{ allowed_methods = ["PUT", "GET"], allowed_origins = ["https://app.staging.example.invalid"], allowed_headers = ["content-type"] }]
    }
    web-static = { versioning = true, kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data" }
    web-frames = { versioning = true, kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data" }
    backups    = { versioning = true, kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-backups" }
  }
}

run "containers_are_private_and_each_uses_its_key" {
  command = plan

  assert {
    condition     = toset([for c in azurerm_storage_container.this : c.name]) == toset(["nexgile-staging-objects", "nexgile-staging-exports", "nexgile-staging-backups"]) && alltrue([for c in azurerm_storage_container.this : c.container_access_type == "private" && !c.encryption_scope_override_enabled])
    error_message = "One private container per bucket but the sites, named as bucket_names, locked to its encryption scope."
  }
  assert {
    condition     = alltrue([for k, s in azurerm_storage_encryption_scope.this : s.key_vault_key_id == var.buckets[k].kms_key_id && s.source == "Microsoft.KeyVault" && s.infrastructure_encryption_required]) && azurerm_storage_container.this["backups"].default_encryption_scope == "backups" && azurerm_storage_encryption_scope.this["backups"].key_vault_key_id == "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-backups"
    error_message = "Every container's scope uses its bucket's key."
  }
  assert {
    condition     = azurerm_role_assignment.account_keys.scope == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c" && azurerm_role_assignment.account_keys.role_definition_name == "Key Vault Crypto Service Encryption User" && data.azurerm_key_vault.keys.name == "nxg-staging-kms-a1b2c"
    error_message = "The account's identity may wrap and unwrap with the keys of the environment's vault, and do nothing else there."
  }
  assert {
    condition     = !azurerm_storage_account.this[0].shared_access_key_enabled && !azurerm_storage_account.this[0].allow_nested_items_to_be_public && azurerm_storage_account.this[0].min_tls_version == "TLS1_2" && azurerm_storage_account.this[0].https_traffic_only_enabled && azurerm_storage_account.this[0].default_to_oauth_authentication && !azurerm_storage_account.this[0].local_user_enabled && !azurerm_storage_account.this[0].sftp_enabled && !azurerm_storage_account.this[0].cross_tenant_replication_enabled
    error_message = "No shared keys, local users or SFTP, no anonymous access, TLS 1.2 or later only: every request is signed by Entra."
  }
  assert {
    condition     = one(azurerm_storage_account.this[0].customer_managed_key).key_vault_key_id == var.buckets["objects"].kms_key_id && azurerm_storage_account.this[0].infrastructure_encryption_enabled
    error_message = "The account's default key is objects' key (storage.ts check: encryption)."
  }
  assert {
    condition     = azurerm_storage_account.this[0].name == "nexgilestaging${substr(sha1("22222222-2222-2222-2222-222222222222"), 0, 5)}" && length(azurerm_storage_account.this[0].name) <= 24
    error_message = "The account's name is the prefix, the environment and five characters of the subscription, in 24 characters at most."
  }
  assert {
    condition     = length(azurerm_management_lock.account) == 1 && azurerm_management_lock.account[0].lock_level == "CanNotDelete" && toset(keys(azurerm_management_lock.site)) == toset(["web-static", "web-frames"]) && alltrue([for l in azurerm_management_lock.site : l.lock_level == "CanNotDelete"])
    error_message = "deletion_protection locks every account against deletion."
  }
}

run "what_storage_ts_check_reads" {
  command = plan

  assert {
    condition     = one(azurerm_storage_account.this[0].blob_properties).versioning_enabled && length(one(azurerm_storage_account.this[0].blob_properties).delete_retention_policy) == 0
    error_message = "versioning: blob versioning on (objects and backups ask for it) and blob soft delete off, so a delete of every version is final."
  }
  assert {
    condition     = one(one(azurerm_storage_account.this[0].blob_properties).container_delete_retention_policy).days == 7
    error_message = "A deleted container is kept 7 days."
  }
  assert {
    condition = alltrue([for k, b in var.buckets : one([for r in azurerm_storage_management_policy.this[0].rule : (
      one(r.filters).prefix_match == toset(["nexgile-staging-${k}/.uploads/"]) && one(r.filters).blob_types == toset(["blockBlob"]) &&
      one(one(r.actions).base_blob).delete_after_days_since_modification_greater_than == 1
    ) if r.name == "${replace(k, "-", "")}uploads"]) if !contains(["web-static", "web-frames"], k)])
    error_message = "lifecycle: every container's upload records under .uploads/ go after a day."
  }
  assert {
    condition     = one([for r in azurerm_storage_management_policy.this[0].rule : one(one(r.actions).version).delete_after_days_since_creation if r.name == "objects"]) == 35 && one([for r in azurerm_storage_management_policy.this[0].rule : one(r.filters).prefix_match if r.name == "objects"]) == toset(["nexgile-staging-objects/"]) && length(one([for r in azurerm_storage_management_policy.this[0].rule : one(r.actions).base_blob if r.name == "objects"])) == 0
    error_message = "lifecycle: objects' old versions go after 35 days, in that container only, and current blobs stay."
  }
  assert {
    condition     = one([for r in azurerm_storage_management_policy.this[0].rule : one(one(r.actions).base_blob).delete_after_days_since_modification_greater_than if r.name == "exports"]) == 8 && one([for r in azurerm_storage_management_policy.this[0].rule : one(one(r.actions).version).delete_after_days_since_creation if r.name == "exports"]) == 1
    error_message = "lifecycle: exports' blobs go after 8 days, and its versions (Azure versions the whole account) after a day."
  }
  assert {
    condition     = length([for r in azurerm_storage_management_policy.this[0].rule : r if contains(["webstatic", "webframes", "backups"], r.name)]) == 0 && length(azurerm_storage_management_policy.this[0].rule) == 5
    error_message = "Buckets without lifecycle settings get their uploads rule alone, and the sites have accounts of their own."
  }
  assert {
    condition     = length(one(azurerm_storage_account.this[0].blob_properties).cors_rule) == 2 && alltrue([for r in one(azurerm_storage_account.this[0].blob_properties).cors_rule : r.allowed_origins == tolist(["https://app.staging.example.invalid"]) && contains(r.allowed_headers, "content-type") && contains(r.allowed_headers, "x-ms-blob-type") && r.exposed_headers == tolist(["etag"])])
    error_message = "cors: the account's list is the rules of objects and exports, and a signed PUT's content-type and x-ms-blob-type are allowed."
  }
  assert {
    condition     = toset(flatten([for r in one(azurerm_storage_account.this[0].blob_properties).cors_rule : r.allowed_methods])) == toset(["PUT", "GET"])
    error_message = "cors: PUT and GET, and no other method."
  }
}

run "web_static_and_web_frames_are_sites_only_front_door_reads" {
  command = plan
  variables {
    allowed_cidrs = ["203.0.113.7/32", "198.51.100.10/31", "192.0.2.0/24"]
  }

  assert {
    condition     = toset(keys(azurerm_storage_account.site)) == toset(["web-static", "web-frames"]) && azurerm_storage_account.site["web-static"].name == "nexgilestagingws${substr(sha1("22222222-2222-2222-2222-222222222222"), 0, 5)}" && azurerm_storage_account.site["web-frames"].name == "nexgilestagingwf${substr(sha1("22222222-2222-2222-2222-222222222222"), 0, 5)}"
    error_message = "web-static and web-frames are accounts of their own, named ws and wf."
  }
  assert {
    condition     = alltrue([for k, a in azurerm_storage_account.site : one(a.network_rules).default_action == "Deny" && one(a.network_rules).ip_rules == toset(["203.0.113.7", "198.51.100.10", "198.51.100.11", "192.0.2.0/24"]) && a.public_network_access == "Enabled"])
    error_message = "A site's firewall admits the deploy job's addresses alone (single addresses without /32, a /31 as its two); Front Door comes in over Private Link."
  }
  assert {
    condition     = alltrue([for k, a in azurerm_storage_account.site : !a.shared_access_key_enabled && !a.allow_nested_items_to_be_public && a.min_tls_version == "TLS1_2" && a.https_traffic_only_enabled && a.infrastructure_encryption_enabled && one(a.customer_managed_key).key_vault_key_id == var.buckets[k].kms_key_id && a.tags["nexgile:bucket"] == "nexgile-staging-${k}"])
    error_message = "A site has the data account's settings, its bucket's key, and names its bucket."
  }
  assert {
    condition     = alltrue([for k, w in azurerm_storage_account_static_website.site : w.index_document == "index.html"]) && length(azurerm_storage_account_static_website.site) == 2
    error_message = "Each site serves its $web container as a static website, / as index.html."
  }
  assert {
    condition     = alltrue([for k, p in azurerm_storage_management_policy.site : length(p.rule) == 1 && one([for r in p.rule : one(r.filters).prefix_match if r.name == "uploads"]) == toset(["$web/.uploads/"])])
    error_message = "A site without lifecycle settings gets the uploads rule alone."
  }
  assert {
    condition     = one(azurerm_storage_account.site["web-static"].blob_properties).versioning_enabled && length(one(azurerm_storage_account.site["web-static"].blob_properties).cors_rule) == 0
    error_message = "A site is versioned as its bucket asks, and takes no browser request but Front Door's."
  }
}

run "the_sites_origins_are_their_websites" {
  command = apply

  assert {
    condition     = toset(keys(output.cdn_origins)) == toset(["web-static", "web-frames"]) && output.cdn_origins["web-static"].host == "nexgilestaginga1b2c.z13.web.core.windows.net" && output.cdn_origins["web-static"].private_link_target_id == azurerm_storage_account.site["web-static"].id
    error_message = "cdn_origins gives Front Door each website's host and its account, which its private connection targets."
  }
}

run "only_sites_make_no_data_account" {
  command = apply
  variables {
    buckets = {
      web-static = { versioning = true, kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data" }
    }
  }

  assert {
    condition     = length(azurerm_storage_account.this) == 0 && length(azurerm_storage_management_policy.this) == 0 && length(azurerm_management_lock.account) == 0 && output.public_endpoint == "" && output.platform_api_identity == "" && length(output.driver_settings) == 0
    error_message = "Without a data bucket there is no data account, and nothing for platform-api."
  }
  assert {
    condition     = toset(keys(output.cdn_origins)) == toset(["web-static"])
    error_message = "The site is still made."
  }
}

run "platform_api_reaches_its_containers_alone" {
  command = apply

  assert {
    condition     = toset(one(azurerm_role_definition.object_data[0].permissions).data_actions) == toset(["Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read", "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/write", "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/delete", "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/deleteBlobVersion/action"]) && length(one(azurerm_role_definition.object_data[0].permissions).actions) == 0
    error_message = "platform-api's role reads, writes and deletes blobs and their versions, and manages nothing."
  }
  assert {
    condition     = azurerm_role_definition.object_data[0].assignable_scopes == tolist(["/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging"]) && azurerm_role_definition.object_data[0].name == "nexgile-staging-object-data"
    error_message = "The role is the environment's, assignable in its resource group alone."
  }
  assert {
    condition     = toset(keys(azurerm_role_assignment.platform_api)) == toset(["objects", "exports"]) && alltrue([for k, a in azurerm_role_assignment.platform_api : a.scope == azurerm_storage_container.this[k].id && a.role_definition_id == azurerm_role_definition.object_data[0].role_definition_resource_id && a.principal_id == "55555555-5555-5555-5555-555555555555"])
    error_message = "platform-api gets that role on objects and exports, and on no other container."
  }
  assert {
    condition     = toset(keys(azurerm_role_assignment.platform_api_account)) == toset(["Storage Blob Delegator", "Reader"]) && alltrue([for a in azurerm_role_assignment.platform_api_account : a.scope == azurerm_storage_account.this[0].id && a.role_definition_name != "Storage Blob Data Owner"])
    error_message = "On the account, platform-api may get a user delegation key and read the settings storage.ts check reads."
  }
  assert {
    condition     = output.endpoint == "" && output.public_endpoint == "https://nexgilestaginga1b2c.blob.core.windows.net"
    error_message = "The server uses the driver's default endpoint (from the account), and signed URLs the account's blob endpoint."
  }
  assert {
    condition     = output.platform_api_identity == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-api-storage"
    error_message = "platform_api_identity is the managed identity's resource id, which api-service/azure binds to the pods."
  }
  assert {
    condition     = output.driver_settings == tomap({ OBJECT_STORAGE_AZURE_ACCOUNT = azurerm_storage_account.this[0].name, OBJECT_STORAGE_AZURE_RESOURCE_ID = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Storage/storageAccounts/nexgilestaginga1b2c" })
    error_message = "The driver gets the account, and the resource id storage.ts check reads it through."
  }
}

run "without_objects_or_exports_platform_api_gets_nothing" {
  command = apply
  variables {
    buckets = {
      backups = { versioning = true, kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-backups" }
    }
  }

  assert {
    condition     = length(azurerm_user_assigned_identity.platform_api) == 0 && length(azurerm_role_definition.object_data) == 0 && length(azurerm_role_assignment.platform_api) == 0 && length(azurerm_role_assignment.platform_api_account) == 0
    error_message = "No identity, role or grant for platform-api without its buckets."
  }
  assert {
    condition     = output.platform_api_identity == "" && length(output.driver_settings) == 0
    error_message = "Nothing for platform-api in the outputs either."
  }
  assert {
    condition     = one(azurerm_storage_account.this[0].customer_managed_key).key_vault_key_id == "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-backups"
    error_message = "Without objects, the account's default key is the first bucket's."
  }
}

run "an_unversioned_account_gets_no_version_rule" {
  command = plan
  variables {
    buckets = {
      exports = {
        versioning = false
        kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
        lifecycle  = { expire_days = 8 }
      }
    }
  }

  assert {
    condition     = !one(azurerm_storage_account.this[0].blob_properties).versioning_enabled && length(one([for r in azurerm_storage_management_policy.this[0].rule : one(r.actions).version if r.name == "exports"])) == 0
    error_message = "Without a versioned bucket, the account is not versioned and no rule deletes versions."
  }
}

run "a_key_id_from_another_cloud_is_refused" {
  command = plan
  variables {
    buckets = {
      backups = { versioning = true, kms_key_id = "arn:aws:kms:us-east-2:111122223333:key/abcd" }
    }
  }
  expect_failures = [data.azurerm_key_vault.keys]
}

run "keys_in_two_vaults_are_refused" {
  command = plan
  variables {
    buckets = {
      objects = {
        versioning = true
        kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
        lifecycle  = { noncurrent_expire_days = 35 }
      }
      backups = { versioning = true, kms_key_id = "https://other-vault.vault.azure.net/keys/nexgile-staging-backups" }
    }
  }
  expect_failures = [data.azurerm_key_vault.keys]
}

run "more_than_five_cors_rules_are_refused" {
  command = plan
  variables {
    buckets = {
      objects = {
        versioning = true
        kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
        lifecycle  = { noncurrent_expire_days = 35 }
        cors       = [for o in ["a", "b", "c"] : { allowed_methods = ["PUT"], allowed_origins = ["https://${o}.example.invalid"] }]
      }
      exports = {
        versioning = false
        kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
        lifecycle  = { expire_days = 8 }
        cors       = [for o in ["a", "b", "c"] : { allowed_methods = ["PUT", "GET"], allowed_origins = ["https://${o}.example.invalid"] }]
      }
    }
  }
  expect_failures = [azurerm_storage_account.this]
}

run "without_deletion_protection_there_is_no_lock" {
  command = plan
  variables {
    deletion_protection = false
  }

  assert {
    condition     = length(azurerm_management_lock.account) == 0 && length(azurerm_management_lock.site) == 0
    error_message = "deletion_protection = false leaves every account unlocked."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_conformance_run_deletes_its_containers_with_their_objects" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = length(azurerm_management_lock.account) == 0 && length(azurerm_management_lock.site) == 0 && azurerm_storage_account.this[0].tags["nexgile:env"] == "conformance" && startswith(azurerm_storage_account.this[0].name, "nexgileconfab12cd") && alltrue([for c in azurerm_storage_container.this : startswith(c.name, "nexgile-confab12cd-")])
    error_message = "An OPS-17 conformance run's account carries its run in its names, has no delete lock, and is destroyed with its containers."
  }
}

# OPS-06 step 5: the data account becomes geo-zone-redundant
run "the_data_account_is_geo_redundant_with_a_replica_region" {
  command = plan
  variables {
    replica_region = "centralus"
  }
  assert {
    condition     = azurerm_storage_account.this[0].account_replication_type == "GZRS" && output.replica == null
    error_message = "Azure copies the account to the region's pair; the azure-blob driver needs no replica bucket."
  }
}
