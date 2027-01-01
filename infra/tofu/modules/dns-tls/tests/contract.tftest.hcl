# Contract tests of the dns-tls module (OPS-02 M1): no cloud account needed.

variables {
  env               = "staging"
  zone_name         = "staging.example.com"
  certificate_names = ["app.staging.example.com"]
  records = [
    { name = "app", type = "CNAME", values = ["cdn.stub.invalid"] },
  ]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "certificates_and_records_without_email" {
  command = plan

  assert {
    condition     = keys(output.certificate_ids) == ["app.staging.example.com"]
    error_message = "One certificate per host name."
  }
  assert {
    condition     = length(output.records) == 1 && length(output.name_servers) == 2 && output.zone_id != ""
    error_message = "No email records until the email provider is chosen; every output present."
  }
}

run "email_records_spf_dkim_and_dmarc_quarantine_at_first" {
  command = plan
  variables {
    email = {
      domain    = "mail.staging.example.com"
      spf       = "v=spf1 include:spf.provider.invalid -all"
      dkim      = [{ selector = "s1", value = "v=DKIM1; k=rsa; p=MIIBIjANBgkq" }]
      dmarc_rua = "dmarc@example.com"
    }
  }

  assert {
    condition     = [for r in output.records : r.name if r.type == "TXT"] == ["mail", "s1._domainkey.mail", "_dmarc.mail"]
    error_message = "SPF on the sending domain, DKIM under <selector>._domainkey, DMARC under _dmarc."
  }
  assert {
    condition     = [for r in output.records : r.values[0] if r.name == "_dmarc.mail"] == ["v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com"]
    error_message = "DMARC starts at p=quarantine."
  }
}

run "email_at_the_zone_apex" {
  command = plan
  variables {
    email = {
      domain = "staging.example.com"
      spf    = "v=spf1 include:spf.provider.invalid ~all"
      dkim   = [{ selector = "s1", value = "v=DKIM1; p=abc" }]
    }
  }

  assert {
    condition     = [for r in output.records : r.name if r.type == "TXT"] == ["@", "s1._domainkey", "_dmarc"]
    error_message = "Apex records use @, s1._domainkey and _dmarc."
  }
}

run "spf_without_all_is_refused" {
  command = plan
  variables {
    email = { domain = "staging.example.com", spf = "v=spf1 include:x", dkim = [{ selector = "s1", value = "p=abc" }] }
  }
  expect_failures = [var.email]
}

run "unknown_dmarc_policy_is_refused" {
  command = plan
  variables {
    email = { domain = "staging.example.com", spf = "v=spf1 -all", dkim = [{ selector = "s1", value = "p=abc" }], dmarc_policy = "block" }
  }
  expect_failures = [var.email]
}

run "email_domain_outside_the_zone_is_refused" {
  command = plan
  variables {
    email = { domain = "example.org", spf = "v=spf1 -all", dkim = [{ selector = "s1", value = "p=abc" }] }
  }
  expect_failures = [var.email]
}

run "certificate_outside_the_zone_is_refused" {
  command = plan
  variables {
    certificate_names = ["app.example.org"]
  }
  expect_failures = [var.certificate_names]
}

run "cdn_name_outside_certificate_names_is_refused" {
  command = plan
  variables {
    cdn_certificate_names = ["frames.staging.example.com"]
  }
  expect_failures = [var.cdn_certificate_names]
}

run "zone_with_trailing_dot_is_refused" {
  command = plan
  variables {
    zone_name = "staging.example.com."
  }
  expect_failures = [var.zone_name]
}

run "unknown_record_type_is_refused" {
  command = plan
  variables {
    records = [{ name = "x", type = "SRVX", values = ["a"] }]
  }
  expect_failures = [var.records]
}

# CTL-16: a name for everything below a domain, and a certificate that the customer brings for it.
run "a_star_has_its_record_and_its_certificate" {
  command = plan
  variables {
    zone_name           = "shop-previews.example"
    certificate_names   = ["*.shop-previews.example"]
    own_certificate_ids = { "*.shop-previews.example" = "certificate-1" }
    records             = [{ name = "*", type = "CNAME", values = ["edge.example.net"] }]
    email               = null
  }
  assert {
    condition     = keys(output.certificate_ids) == ["*.shop-previews.example"] && output.records[0].name == "*"
    error_message = "One record and one certificate for every name below the domain."
  }
}

run "a_certificate_of_ones_own_is_known_by_its_host_name" {
  command = plan
  variables {
    cdn_own_certificates = { "*.shop-previews.example" = { key_vault_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/shop/providers/Microsoft.KeyVault/vaults/shop1-previews", name = "previews" } }
  }
  assert {
    condition     = keys(output.cdn_own_certificate_ids) == ["*.shop-previews.example"]
    error_message = "The other zone finds the certificate by the name that it is for."
  }
}

run "a_secret_s_address_is_refused_as_a_key_vault" {
  command = plan
  variables {
    cdn_own_certificates = { "*.shop-previews.example" = { key_vault_id = "https://shop1-previews.vault.azure.net/", name = "previews" } }
  }
  expect_failures = [var.cdn_own_certificates]
}

run "a_certificate_of_ones_own_for_a_name_that_is_not_asked_for_is_refused" {
  command = plan
  variables {
    own_certificate_ids = { "*.somebody-else.example" = "certificate-1" }
  }
  expect_failures = [var.own_certificate_ids]
}
