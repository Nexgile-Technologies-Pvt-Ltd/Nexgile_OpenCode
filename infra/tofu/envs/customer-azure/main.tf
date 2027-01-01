# One customer's installation on Azure (CTL-10). Everything that both clouds have
# is in infra/tofu/single-customer; here is only what Azure has of its own.

# Every resource is in this one group, so the customer sees at a glance what
# belongs to the installation and what it costs. The modules read it when OpenTofu
# plans, so the very first apply makes it alone (-target), before the base.
resource "azurerm_resource_group" "installation" {
  name     = "nexgile-cust${var.customer.name}"
  location = var.customer.region
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = try(coalesce(var.customer.cost_center, "customer"), "customer")
    "nexgile:env"         = "cust${var.customer.name}"
  }
}

module "installation" {
  source            = "../../single-customer"
  cloud             = "azure"
  customer          = var.customer
  web_headers_files = var.web_headers_files
}

# platform-api wraps its own keys (the organisation's secrets, sign-in keys) with
# the key workspace-secrets, and nobody else may (docs/cloud/secrets-and-keys.md).
locals {
  # https://<vault>.vault.azure.net/keys/<name>, as rights on it are written.
  keys_key = regex("^https://([^.]+)\\.vault\\.azure\\.net/keys/([^/]+)$", module.installation.platform_api.keys_key_id)
}

resource "azurerm_role_assignment" "wrap_keys" {
  scope                = "${azurerm_resource_group.installation.id}/providers/Microsoft.KeyVault/vaults/${local.keys_key[0]}/keys/${local.keys_key[1]}"
  role_definition_name = "Key Vault Crypto User"
  principal_id         = module.installation.platform_api.principal
  principal_type       = "ServicePrincipal"
}
