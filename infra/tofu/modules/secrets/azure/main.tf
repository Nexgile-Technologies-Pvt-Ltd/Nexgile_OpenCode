# Azure implementation of the secrets module (OPS-02 M2). Key Vault encrypts
# secret values itself and takes no customer key per secret, so the entries live
# in the vault that holds kms_key_id's key (the kms module's vault): the same
# firewall, purge protection and audit log. Secret names are the contract's
# names in Key Vault's alphabet (DATABASE_URL -> database-url).
#
# Key Vault has no empty secret, so each entry is created with the write-only
# placeholder "unset", which never reaches OpenTofu's state; a person then sets
# the value as a new version, which OpenTofu leaves alone. Readers are object
# ids of workload identities and get "Key Vault Secrets User" on their secret
# alone; no vault-wide reader role is granted (OPS-05 checks). The kms folder
# lets the deploying identity manage the vault's secrets.

locals {
  vault_name = try(regex("^https://([a-z0-9-]{3,24})\\.vault\\.azure\\.net/keys/[A-Za-z0-9-]+/?$", var.kms_key_id)[0], "")
  uuid       = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
  # Keyed by position: on an environment's first apply a reader may not exist
  # yet, and the plan must still know how many grants there are. A reader that
  # is not an object id is refused by the precondition below.
  grants = merge([for n, ids in var.readers : {
    for i, id in ids : "${n} ${i}" => { name = n, principal = id }
  }]...)
}

data "azurerm_key_vault" "this" {
  name                = local.vault_name
  resource_group_name = "nexgile-${var.env}"

  lifecycle {
    precondition {
      condition     = local.vault_name != ""
      error_message = "On Azure, kms_key_id is a versionless Key Vault key id (https://<vault>.vault.azure.net/keys/<name>), as the kms module outputs."
    }
  }
}

resource "azurerm_key_vault_secret" "this" {
  for_each         = toset(var.names)
  name             = lower(replace(each.key, "_", "-"))
  key_vault_id     = data.azurerm_key_vault.this.id
  value_wo         = "unset"
  value_wo_version = 1
  tags             = merge(local.tags, { "nexgile:path" = local.secret_paths[each.key] })

  lifecycle {
    precondition {
      condition     = alltrue(flatten([for n, ids in var.readers : [for id in ids : can(regex(local.uuid, id))]]))
      error_message = "On Azure, readers are object ids (UUIDs) of workload identities."
    }
  }
}

resource "azurerm_role_assignment" "readers" {
  for_each             = local.grants
  scope                = azurerm_key_vault_secret.this[each.value.name].resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = each.value.principal
  principal_type       = "ServicePrincipal"
}

locals {
  outputs = {
    secret_refs = { for n in var.names : n => azurerm_key_vault_secret.this[n].versionless_id }
  }
}

# OPS-06's copies of the secrets in another region come with this cloud's
# conformance account (#580 D); until then a replica is refused rather than
# ignored.
resource "terraform_data" "replica" {
  count = var.replica == null ? 0 : 1
  input = var.replica.region

  lifecycle {
    precondition {
      condition     = var.replica == null
      error_message = "replica is not supported on Azure yet: copies of the secrets in another region come with its conformance account (OPS-06, #580 D)."
    }
  }
}
