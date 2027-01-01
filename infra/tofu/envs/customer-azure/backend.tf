# State of one customer's installation. Every customer has a state of its own, in a
# storage account in the subscription that holds the installation, so nothing about
# one stands beside another's. The names are given to tofu init and written
# nowhere here:
#
#   tofu init -reconfigure -backend-config=customers/<name>.backend.hcl
#
# docs/cloud/single-customer.md makes the storage account (versioned, private, no
# account keys). A lease on the blob keeps two people from applying at once.

terraform {
  backend "azurerm" {
    container_name   = "tofu-state"
    key              = "installation.tfstate"
    use_azuread_auth = true
  }
}
