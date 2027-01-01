# Whoever applies signs in to the account that holds the installation, for
# example with an IAM Identity Center profile (AWS_PROFILE). Nothing here names a
# key, and a sign-in of any other account is refused.

provider "aws" {
  region              = var.customer.region
  allowed_account_ids = [var.customer.account]
}

# The cluster's Kubernetes API, for the objects that api-service and runner-hosts
# make in it. kubernetes_manifest reads the cluster when OpenTofu plans, so the
# first apply makes the cluster first (docs/cloud/single-customer.md).
provider "kubernetes" {
  host                   = module.installation.cluster.api_endpoint
  cluster_ca_certificate = base64decode(module.installation.cluster.ca_certificate)
  exec {
    api_version = "client.authentication.k8s.io/v1beta1"
    command     = "aws"
    args        = ["eks", "get-token", "--cluster-name", module.installation.cluster.id, "--region", var.customer.region]
  }
}
