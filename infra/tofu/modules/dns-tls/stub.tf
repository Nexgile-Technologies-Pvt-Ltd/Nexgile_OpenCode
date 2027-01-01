# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2) replaces this file with its resources.

locals {
  outputs = {
    cdn_own_certificate_ids = { for host, c in var.cdn_own_certificates : host => "stub-own-certificate-${host}" }
    zone_id                 = "stub-zone-${var.zone_name}"
    name_servers            = ["ns1.stub.invalid", "ns2.stub.invalid"]
    certificate_ids         = { for n in var.certificate_names : n => "stub-certificate-${n}" }
  }
}
