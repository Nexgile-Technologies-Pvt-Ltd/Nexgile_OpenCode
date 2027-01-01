# Whoever applies signs in to the subscription that holds the installation (az
# login). Nothing here names a key, and only this subscription is touched.

provider "azurerm" {
  subscription_id = var.customer.account
  features {
    # A group that still holds something is never deleted by mistake.
    resource_group {
      prevent_deletion_if_contains_resources = true
    }
    # The vault has purge protection: what is deleted can be brought back.
    key_vault {
      purge_soft_delete_on_destroy          = false
      purge_soft_deleted_keys_on_destroy    = false
      purge_soft_deleted_secrets_on_destroy = false
      recover_soft_deleted_key_vaults       = true
    }
  }
}

# The cluster's Kubernetes API, for the objects that api-service and runner-hosts
# make in it. kubernetes_manifest reads the cluster when OpenTofu plans, so the
# first apply makes the cluster first (docs/cloud/single-customer.md). kubelogin
# turns the same az sign-in into a token for the cluster; the id is the one that
# Microsoft gives AKS's own server application, the same in every tenant.
provider "kubernetes" {
  host                   = module.installation.cluster.api_endpoint
  cluster_ca_certificate = base64decode(module.installation.cluster.ca_certificate)
  exec {
    api_version = "client.authentication.k8s.io/v1beta1"
    command     = "kubelogin"
    args        = ["get-token", "--login", "azurecli", "--server-id", "6dae42f8-4368-4678-94ff-3960e28e3630"]
  }
}
