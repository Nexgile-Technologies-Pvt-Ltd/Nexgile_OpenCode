# Tests of the AWS dns-tls folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_route53_zone" {
    defaults = {
      zone_id      = "Z0123456789ABCDEFGHIJ"
      name_servers = ["ns-1.awsdns-01.org", "ns-2.awsdns-02.co.uk"]
    }
  }
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-2:111111111111:certificate/00000000-0000-0000-0000-000000000000"
      domain_validation_options = [{
        domain_name           = "app.staging.example.com"
        resource_record_name  = "_abc.app.staging.example.com."
        resource_record_type  = "CNAME"
        resource_record_value = "_def.acm-validations.aws."
      }]
    }
  }
}

variables {
  env               = "staging"
  zone_name         = "staging.example.com"
  certificate_names = ["app.staging.example.com"]
  records = [
    { name = "status", type = "CNAME", values = ["stats.example.net"] },
  ]
  email = {
    domain = "staging.example.com"
    spf    = "v=spf1 include:amazonses.com -all"
    dkim   = [{ selector = "ses1", value = "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789ABCDEF" }]
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_zone_holds_the_callers_and_the_email_records" {
  command = plan

  assert {
    condition     = aws_route53_zone.this.name == "staging.example.com" && !aws_route53_zone.this.force_destroy
    error_message = "One zone, never force-deleted."
  }
  assert {
    condition     = toset(keys(aws_route53_record.this)) == toset(["status CNAME", "@ TXT", "ses1._domainkey TXT", "_dmarc TXT"])
    error_message = "The caller's records plus SPF, DKIM and DMARC."
  }
  assert {
    condition     = aws_route53_record.this["@ TXT"].name == "staging.example.com" && aws_route53_record.this["status CNAME"].name == "status.staging.example.com"
    error_message = "@ is the apex; other names are inside the zone."
  }
  assert {
    condition     = one(aws_route53_record.this["_dmarc TXT"].records) == "v=DMARC1; p=quarantine"
    error_message = "DMARC starts at quarantine."
  }
  assert {
    condition     = strcontains(one(aws_route53_record.this["ses1._domainkey TXT"].records), "\"\"") && alltrue([for part in split("\"\"", one(aws_route53_record.this["ses1._domainkey TXT"].records)) : length(part) <= 255])
    error_message = "A DKIM value over 255 characters is split into quoted strings of at most 255."
  }
}

run "certificates_are_dns_validated" {
  command = plan

  assert {
    condition     = aws_acm_certificate.this["app.staging.example.com"].validation_method == "DNS"
    error_message = "Certificates are validated through DNS."
  }
}

run "outputs_come_from_the_zone_and_the_validated_certificates" {
  command = apply

  assert {
    condition     = output.zone_id == "Z0123456789ABCDEFGHIJ" && length(output.name_servers) == 2
    error_message = "zone_id and name_servers come from the zone (Aryan delegates the domain to these name servers)."
  }
  assert {
    condition     = startswith(output.certificate_ids["app.staging.example.com"], "arn:aws:acm:")
    error_message = "certificate_ids are the validated certificates' ARNs."
  }
  assert {
    condition     = aws_route53_record.validation["app.staging.example.com"].type == "CNAME"
    error_message = "One validation record per certificate."
  }
}

run "a_certificate_outside_the_zone_is_refused" {
  command = plan
  variables {
    certificate_names = ["app.example.org"]
  }
  expect_failures = [var.certificate_names]
}
