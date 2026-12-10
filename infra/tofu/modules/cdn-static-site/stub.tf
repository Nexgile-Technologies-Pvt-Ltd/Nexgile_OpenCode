# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2 and M3) replaces this file with its resources.

locals {
  outputs = {
    cdn_host_name = "stub-cdn-${replace(var.host_name, ".", "-")}.invalid"
    dns_records   = [{ type = "CNAME", values = ["stub-cdn-${replace(var.host_name, ".", "-")}.invalid"] }]
  }
}
