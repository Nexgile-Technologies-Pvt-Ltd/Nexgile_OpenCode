# The conformance workflow (OPS-17) logs in to the conformance tenancy without
# a stored key: it exchanges the job's GitHub OIDC token for a short-lived
# session token in the tenancy's identity domain and hands the provider that
# profile.

provider "oci" {
  region              = var.oci.region
  auth                = "SecurityToken"
  config_file_profile = "conformance"
}
