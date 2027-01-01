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
  assert {
    condition     = "EC_prime256v1" == aws_acm_certificate.this["app.staging.example.com"].key_algorithm
    error_message = "Certificates are ECDSA P-256."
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

run "cdn_certificates_are_issued_in_us_east_1" {
  command = apply

  # The mocked provider answers every certificate the same way; the CDN's
  # come back from us-east-1.
  override_resource {
    target = aws_acm_certificate.cdn
    values = {
      arn = "arn:aws:acm:us-east-1:111111111111:certificate/11111111-1111-1111-1111-111111111111"
      domain_validation_options = [{
        domain_name           = "app.staging.example.com"
        resource_record_name  = "_cdn.app.staging.example.com."
        resource_record_type  = "CNAME"
        resource_record_value = "_cdn.acm-validations.aws."
      }]
    }
  }
  variables {
    certificate_names     = ["app.staging.example.com", "api.staging.example.com"]
    cdn_certificate_names = ["app.staging.example.com"]
  }

  assert {
    condition     = aws_acm_certificate.cdn["app.staging.example.com"].region == "us-east-1" && aws_acm_certificate_validation.cdn["app.staging.example.com"].region == "us-east-1"
    error_message = "CloudFront's certificates are requested and validated in us-east-1."
  }
  assert {
    condition     = keys(aws_acm_certificate.cdn) == ["app.staging.example.com"] && keys(aws_acm_certificate.this) == ["api.staging.example.com"]
    error_message = "The CDN's names get us-east-1 certificates; the rest stay in the environment's region."
  }
  assert {
    condition     = strcontains(output.certificate_ids["app.staging.example.com"], ":us-east-1:") && strcontains(output.certificate_ids["api.staging.example.com"], ":us-east-2:")
    error_message = "certificate_ids maps each name to the validated certificate in the region its user needs."
  }
  assert {
    condition     = aws_route53_record.validation["app.staging.example.com"].name == "_cdn.app.staging.example.com." && aws_route53_record.validation["app.staging.example.com"].zone_id == aws_route53_zone.this.zone_id
    error_message = "A us-east-1 certificate is validated through this zone too."
  }
  assert {
    condition     = "EC_prime256v1" == aws_acm_certificate.cdn["app.staging.example.com"].key_algorithm
    error_message = "CloudFront's certificates are ECDSA P-256 too."
  }
}

# CTL-16: AWS makes and renews the certificate for every name below a domain itself.
run "a_star_has_its_record_and_a_certificate_of_the_cloud" {
  command = apply

  override_resource {
    target = aws_acm_certificate.cdn
    values = {
      arn = "arn:aws:acm:us-east-1:111111111111:certificate/11111111-1111-1111-1111-111111111111"
      domain_validation_options = [{
        domain_name           = "*.shop-previews.example"
        resource_record_name  = "_cdn.shop-previews.example."
        resource_record_type  = "CNAME"
        resource_record_value = "_cdn.acm-validations.aws."
      }]
    }
  }
  variables {
    zone_name             = "shop-previews.example"
    certificate_names     = ["*.shop-previews.example"]
    cdn_certificate_names = ["*.shop-previews.example"]
    records               = [{ name = "*", type = "CNAME", values = ["d222222abcdef8.cloudfront.net"] }]
    email                 = null
  }
  assert {
    condition     = aws_acm_certificate.cdn["*.shop-previews.example"].domain_name == "*.shop-previews.example" && strcontains(output.certificate_ids["*.shop-previews.example"], ":us-east-1:")
    error_message = "One certificate for all names below the domain, where CloudFront takes it from."
  }
  assert {
    condition     = aws_route53_record.this["* CNAME"].name == "*.shop-previews.example" && output.cdn_own_certificate_ids == {}
    error_message = "Every name below the domain leads to the CDN, and nobody has to bring a certificate."
  }
}

run "a_cdn_name_outside_certificate_names_is_refused" {
  command = plan
  variables {
    cdn_certificate_names = ["frames.staging.example.com"]
  }
  expect_failures = [var.cdn_certificate_names]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
