# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2) replaces this file with its resources.

locals {
  outputs = {
    repository_urls = { for r in var.repositories : r => "registry.stub.invalid/nexgile-${var.env}/${r}" }
  }
}
