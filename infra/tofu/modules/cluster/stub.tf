# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (modules/cluster/<provider>/) replaces this file with its
# resources.

locals {
  outputs = {
    cluster_id     = local.cluster_name
    api_endpoint   = "https://${local.cluster_name}.cluster.stub.invalid"
    ca_certificate = base64encode("stub-certificate-authority")
  }
}
