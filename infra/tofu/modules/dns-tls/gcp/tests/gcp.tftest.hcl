# Tests of the Google Cloud dns-tls folder (OPS-02 M2) on a mocked provider.

mock_provider "google" {
  mock_resource "google_dns_managed_zone" {
    defaults = {
      id           = "projects/nexgile-staging/managedZones/nexgile-staging-staging-example-com"
      name_servers = ["ns-cloud-a1.googledomains.com.", "ns-cloud-a2.googledomains.com."]
    }
  }
  mock_resource "google_certificate_manager_dns_authorization" {
    defaults = {
      id                  = "projects/nexgile-staging/locations/global/dnsAuthorizations/app"
      dns_resource_record = [{ name = "_acme-challenge.app.staging.example.com.", type = "CNAME", data = "abc.authorize.certificatemanager.goog." }]
    }
  }
  mock_resource "google_certificate_manager_certificate" {
    defaults = {
      id = "projects/nexgile-staging/locations/global/certificates/nexgile-staging-app-staging-example-com"
    }
  }
}

variables {
  env               = "staging"
  zone_name         = "staging.example.com"
  certificate_names = ["app.staging.example.com"]
  records           = [{ name = "status", type = "CNAME", values = ["stats.example.net."] }]
  email = {
    domain = "staging.example.com"
    spf    = "v=spf1 include:_spf.example.net -all"
    dkim   = [{ selector = "s1", value = "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789ABCDEF" }]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "a_signed_public_zone_with_every_record" {
  command = plan
  assert {
    condition     = google_dns_managed_zone.this.dns_name == "staging.example.com." && google_dns_managed_zone.this.dnssec_config[0].state == "on" && !google_dns_managed_zone.this.force_destroy
    error_message = "One public zone with DNSSEC, never force-deleted."
  }
  assert {
    condition     = toset(keys(google_dns_record_set.this)) == toset(["status CNAME", "@ TXT", "s1._domainkey TXT", "_dmarc TXT"])
    error_message = "The caller's records plus SPF, DKIM and DMARC."
  }
  assert {
    condition     = one(google_dns_record_set.this["_dmarc TXT"].rrdatas) == "\"v=DMARC1; p=quarantine\""
    error_message = "TXT values are quoted."
  }
  assert {
    condition     = length(regexall("\"[^\"]*\"", one(google_dns_record_set.this["s1._domainkey TXT"].rrdatas))) == 2
    error_message = "A DKIM value over 255 characters becomes two quoted strings."
  }
}

run "certificates_are_dns_authorized" {
  command = apply
  assert {
    condition     = google_dns_record_set.authorization["app.staging.example.com"].type == "CNAME" && startswith(output.certificate_ids["app.staging.example.com"], "projects/")
    error_message = "Each certificate has its authorization record; certificate_ids are certificate resource names."
  }
  assert {
    condition     = length(output.name_servers) == 2 && output.zone_id != ""
    error_message = "zone_id and name_servers come from the zone."
  }
}

run "a_certificate_outside_the_zone_is_refused" {
  command = plan
  variables {
    certificate_names = ["app.example.org"]
  }
  expect_failures = [var.certificate_names]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
