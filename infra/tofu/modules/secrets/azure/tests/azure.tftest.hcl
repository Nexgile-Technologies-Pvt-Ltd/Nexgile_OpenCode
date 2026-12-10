# Tests of the Azure secrets folder (OPS-02 M2) on a mocked provider.

mock_provider "azurerm" {
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c"
    }
  }
  mock_resource "azurerm_key_vault_secret" {
    defaults = {
      resource_versionless_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c/secrets/database-url"
      versionless_id          = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/database-url"
    }
  }
}

variables {
  env        = "staging"
  names      = ["DATABASE_URL", "SESSION_SECRET"]
  kms_key_id = "https://nxg-staging-kms-a1b2c.vault.azure.net/keys/nexgile-staging-data"
  readers = {
    DATABASE_URL = ["44444444-4444-4444-4444-444444444444"]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "secrets_live_in_the_data_keys_vault_as_placeholders" {
  command = plan
  assert {
    condition     = data.azurerm_key_vault.this.name == "nxg-staging-kms-a1b2c" && data.azurerm_key_vault.this.resource_group_name == "nexgile-staging"
    error_message = "Secrets go to the vault that holds the data key."
  }
  assert {
    condition     = toset([for s in azurerm_key_vault_secret.this : s.name]) == toset(["database-url", "session-secret"]) && azurerm_key_vault_secret.this["DATABASE_URL"].tags["nexgile:path"] == "nexgile/staging/DATABASE_URL"
    error_message = "Names use Key Vault's alphabet and carry the contract's path."
  }
  assert {
    condition     = alltrue([for s in azurerm_key_vault_secret.this : s.value == null && s.value_wo == null && s.value_wo_version == 1])
    error_message = "No value reaches the plan or state: the placeholder is write-only."
  }
}

run "only_the_named_readers_get_access" {
  command = plan
  assert {
    condition     = keys(azurerm_role_assignment.readers) == ["DATABASE_URL 0"] && azurerm_role_assignment.readers["DATABASE_URL 0"].principal_id == "44444444-4444-4444-4444-444444444444" && azurerm_role_assignment.readers["DATABASE_URL 0"].role_definition_name == "Key Vault Secrets User"
    error_message = "Each reader gets Secrets User on its own secret, and nobody else does."
  }
  assert {
    condition     = alltrue([for a in azurerm_role_assignment.readers : a.role_definition_name == "Key Vault Secrets User" && a.scope == azurerm_key_vault_secret.this["DATABASE_URL"].resource_versionless_id])
    error_message = "The grant's scope is the one secret, never the vault."
  }
}

run "a_wildcard_reader_is_refused" {
  command = plan
  variables {
    readers = { DATABASE_URL = ["*"] }
  }
  expect_failures = [var.readers]
}

run "a_reader_that_is_not_an_object_id_is_refused" {
  command = plan
  variables {
    readers = { DATABASE_URL = ["serviceAccount:api@example.iam.gserviceaccount.com"] }
  }
  expect_failures = [azurerm_key_vault_secret.this]
}

run "a_key_id_from_another_cloud_is_refused" {
  command = plan
  variables {
    kms_key_id = "arn:aws:kms:us-east-2:111122223333:key/abcd"
  }
  expect_failures = [data.azurerm_key_vault.this]
}

run "refs_are_versionless_secret_ids" {
  command = apply
  assert {
    condition     = alltrue([for r in values(output.secret_refs) : startswith(r, "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/")]) && length(output.secret_refs) == 2
    error_message = "secret_refs are versionless secret ids, never values."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_replica_is_refused_for_now" {
  command = plan
  variables {
    replica = { region = "centralus", kms_key_id = "a-key-in-centralus" }
  }
  expect_failures = [terraform_data.replica]
}
