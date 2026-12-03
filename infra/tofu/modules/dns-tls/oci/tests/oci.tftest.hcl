# Tests of the Oracle Cloud dns-tls folder (OPS-02 M2) on a mocked provider.

mock_provider "oci" {
  mock_resource "oci_dns_zone" {
    defaults = {
      id          = "ocid1.dns-zone.oc1..zone"
      nameservers = [{ hostname = "ns1.p68.dns.oraclecloud.net" }, { hostname = "ns2.p68.dns.oraclecloud.net" }]
    }
  }
}

variables {
  env               = "staging"
  zone_name         = "staging.example.com"
  certificate_names = []
  records = [
    { name = "status", type = "CNAME", values = ["stats.example.net."] },
    { name = "@", type = "MX", values = ["10 mx1.example.net."] },
  ]
  email = {
    domain = "staging.example.com"
    spf    = "v=spf1 include:_spf.example.net -all"
    dkim   = [{ selector = "s1", value = "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789ABCDEF" }]
  }
  oci = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "a_signed_public_zone_with_every_record" {
  command = plan
  assert {
    condition     = oci_dns_zone.this.name == "staging.example.com" && oci_dns_zone.this.zone_type == "PRIMARY" && oci_dns_zone.this.dnssec_state == "ENABLED"
    error_message = "One public zone, signed with DNSSEC."
  }
  assert {
    condition     = toset(keys(oci_dns_rrset.this)) == toset(["status CNAME", "@ MX", "@ TXT", "s1._domainkey TXT", "_dmarc TXT"]) && oci_dns_rrset.this["status CNAME"].domain == "status.staging.example.com"
    error_message = "The records and the SPF, DKIM and DMARC records are in the zone."
  }
  assert {
    condition     = length(regexall("\"", one(oci_dns_rrset.this["s1._domainkey TXT"].items).rdata)) == 4
    error_message = "A TXT value longer than 255 characters is split into quoted strings."
  }
}

run "certificates_are_refused_until_decided" {
  command = plan
  variables {
    certificate_names = ["app.staging.example.com"]
  }
  expect_failures = [oci_dns_zone.this]
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [oci_dns_zone.this]
}

run "outputs_after_apply" {
  command = apply
  assert {
    condition     = output.name_servers == ["ns1.p68.dns.oraclecloud.net", "ns2.p68.dns.oraclecloud.net"] && output.certificate_ids == {}
    error_message = "name_servers are the zone's, for the delegation."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
