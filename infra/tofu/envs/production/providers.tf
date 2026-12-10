# Nexgile's own environments run on AWS (D2, ADR 0002). The person or the deploy
# role applying this environment brings its own account's credentials;
# nothing here names a key.

provider "aws" {
  region = var.region
  # Credentials for any other account (ops, the other environment) never
  # apply here.
  allowed_account_ids = [var.account_id]
}

# The cluster's Kubernetes API, for the objects api-service and runner-hosts
# create in it. kubernetes_manifest reads the cluster when OpenTofu plans, so an
# environment's first apply creates the cluster first (README). The token comes
# from the same AWS sign-in as the aws provider, and the API answers only inside
# the network and from cluster.api_allowed_cidrs.
provider "kubernetes" {
  host                   = module.cluster.api_endpoint
  cluster_ca_certificate = base64decode(module.cluster.ca_certificate)
  exec {
    api_version = "client.authentication.k8s.io/v1beta1"
    command     = "aws"
    args        = ["eks", "get-token", "--cluster-name", module.cluster.cluster_id, "--region", var.region]
  }
}
