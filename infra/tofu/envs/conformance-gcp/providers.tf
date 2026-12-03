# The conformance workflow (OPS-17) logs in to the nexgile-conformance project
# through GitHub's OIDC federation; nothing here names a key.

provider "google" {
  project = var.project
  region  = var.region
}
