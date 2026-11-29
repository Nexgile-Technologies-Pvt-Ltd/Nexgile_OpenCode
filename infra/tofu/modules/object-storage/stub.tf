# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2) replaces this file with its resources.

locals {
  outputs = {
    endpoint              = "https://storage.stub.invalid"
    public_endpoint       = "https://storage.stub.invalid"
    platform_api_identity = "stub-identity:${var.env}:platform-api-storage"
  }
}
