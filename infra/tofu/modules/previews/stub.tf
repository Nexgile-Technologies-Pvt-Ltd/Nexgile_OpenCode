# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation replaces this file with its resources.

locals {
  outputs = {
    dns_records = [{ type = "CNAME", values = ["stub-previews-${replace(var.domain, ".", "-")}.invalid"] }]
  }
}
