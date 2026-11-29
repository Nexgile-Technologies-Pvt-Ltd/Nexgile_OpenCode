# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M3) replaces this file with its resources.

locals {
  outputs = {
    public_url       = var.public ? "https://${var.name}-${var.env}-lb.stub.invalid" : null
    internal_address = "${var.name}.${var.env}.internal.stub.invalid:${var.internal_port}"
    service_identity = "stub-identity:${var.env}:${var.name}"
  }
}
