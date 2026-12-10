# The conformance workflow (OPS-17) logs in to the conformance subscription
# through GitHub's OIDC federation (ARM_USE_OIDC, ARM_CLIENT_ID and
# ARM_TENANT_ID in its job); nothing here names a key.

provider "azurerm" {
  subscription_id = var.subscription_id
  features {
    # A run's destroy takes its resource group even if something the run did
    # not declare is still in it.
    resource_group {
      prevent_deletion_if_contains_resources = false
    }
    # Purge protection keeps a deleted vault, key or secret through its
    # retention anyway, and each run's names are its own: nothing waits on a
    # purge.
    key_vault {
      purge_soft_delete_on_destroy          = false
      purge_soft_deleted_keys_on_destroy    = false
      purge_soft_deleted_secrets_on_destroy = false
    }
  }
}
