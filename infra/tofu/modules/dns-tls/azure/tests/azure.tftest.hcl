# Tests of the Azure dns-tls folder (OPS-02 M2) on a mocked provider.

mock_provider "azurerm" {
  mock_data "azurerm_resource_group" {
    defaults = {
      location = "eastus2"
    }
  }
  mock_resource "azurerm_dns_zone" {
    defaults = {
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/dnsZones/staging.example.com"
      name_servers = ["ns1-01.azure-dns.com.", "ns2-01.azure-dns.net."]
    }
  }
  mock_resource "azurerm_cdn_frontdoor_profile" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_secret" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/secrets/any-shop-previews-example"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_custom_domain" {
    defaults = {
      id               = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/customDomains/app-staging-example-com"
      validation_token = "mock-validation-token"
    }
  }
}

variables {
  env               = "staging"
  zone_name         = "staging.example.com"
  certificate_names = ["app.staging.example.com", "staging.example.com"]
  records = [
    { name = "status", type = "CNAME", values = ["stats.example.net."] },
    { name = "@", type = "MX", values = ["10 mx1.example.net.", "20 mx2.example.net."] },
    { name = "@", type = "CAA", values = ["0 issue \"digicert.com\"", "0 iodef \"mailto:security@example.com\""] },
  ]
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

run "a_public_zone_with_every_record" {
  command = plan
  assert {
    condition     = azurerm_dns_zone.this.name == "staging.example.com" && azurerm_dns_zone.this.resource_group_name == "nexgile-staging"
    error_message = "One public zone, in the environment's resource group."
  }
  assert {
    condition     = azurerm_dns_cname_record.this["status CNAME"].record == "stats.example.net." && toset(keys(azurerm_dns_txt_record.this)) == toset(["@ TXT", "s1._domainkey TXT", "_dmarc TXT"])
    error_message = "The records and the SPF, DKIM and DMARC records are in the zone."
  }
  assert {
    condition     = startswith(one([for r in azurerm_dns_txt_record.this["_dmarc TXT"].record : r.value]), "v=DMARC1; p=")
    error_message = "TXT values are kept as given."
  }
  assert {
    condition     = toset([for r in azurerm_dns_mx_record.this["@ MX"].record : "${r.preference} ${r.exchange}"]) == toset(["10 mx1.example.net.", "20 mx2.example.net."])
    error_message = "MX values split into preference and exchange."
  }
  assert {
    condition     = toset([for r in azurerm_dns_caa_record.this["@ CAA"].record : "${r.flags}|${r.tag}|${r.value}"]) == toset(["0|issue|digicert.com", "0|iodef|mailto:security@example.com"])
    error_message = "CAA values split into flags, tag and value."
  }
}

run "certificates_are_front_door_managed_and_dns_validated" {
  command = plan
  assert {
    condition     = azurerm_cdn_frontdoor_profile.this[0].name == "nexgile-staging" && azurerm_cdn_frontdoor_profile.this[0].sku_name == "Premium_AzureFrontDoor" && alltrue([for d in azurerm_cdn_frontdoor_custom_domain.this : one(d.tls).certificate_type == "ManagedCertificate" && one(d.tls).minimum_version == "TLS12"])
    error_message = "Each certificate name is a Front Door custom domain with a managed certificate."
  }
  assert {
    condition     = azurerm_dns_txt_record.validation["app.staging.example.com"].name == "_dnsauth.app" && azurerm_dns_txt_record.validation["staging.example.com"].name == "_dnsauth"
    error_message = "Each domain is validated by its _dnsauth record in the zone."
  }
}

run "a_second_zone_joins_the_front_door_of_the_first" {
  command = plan
  variables {
    cdn_shared_with = ["/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/customDomains/app-staging-example-com"]
  }
  assert {
    condition     = length(azurerm_cdn_frontdoor_profile.this) == 0 && alltrue([for d in azurerm_cdn_frontdoor_custom_domain.this : d.cdn_frontdoor_profile_id == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging"])
    error_message = "An environment has one Front Door profile, whichever zone a name is in."
  }
}

run "no_certificates_no_front_door" {
  command = plan
  variables {
    certificate_names = []
  }
  assert {
    condition     = length(azurerm_cdn_frontdoor_profile.this) == 0 && length(azurerm_cdn_frontdoor_custom_domain.this) == 0
    error_message = "Without certificate names there is no Front Door profile."
  }
}

# CTL-16: the call that makes the profile reads the customer's certificate, and
# the zone of the previews uses it for every name below their domain.
run "front_door_reads_a_certificate_of_the_customer_as_itself" {
  command = apply

  # The provider says who Front Door is only where the profile has an identity.
  override_resource {
    target = azurerm_cdn_frontdoor_profile.this
    values = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging"
      identity = { principal_id = "77777777-7777-7777-7777-777777777777" }
    }
  }
  variables {
    cdn_own_certificates = { "*.shop-previews.example" = { key_vault_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/shop/providers/Microsoft.KeyVault/vaults/shop1-previews", name = "previews" } }
  }
  assert {
    condition     = azurerm_cdn_frontdoor_profile.this[0].identity[0].type == "SystemAssigned"
    error_message = "Front Door is somebody of its own, and no password of anybody is stored."
  }
  assert {
    condition     = [for r in azurerm_role_assignment.own_certificate : "${r.role_definition_name} on ${r.scope}"] == ["Key Vault Secrets User on /subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/shop/providers/Microsoft.KeyVault/vaults/shop1-previews"]
    error_message = "It reads that one vault and may change nothing there."
  }
  assert {
    condition     = one(one(azurerm_cdn_frontdoor_secret.own["*.shop-previews.example"].secret).customer_certificate).key_vault_certificate_id == "https://shop1-previews.vault.azure.net/certificates/previews"
    error_message = "Without a version in the address Front Door takes a new certificate by itself."
  }
  assert {
    condition     = keys(output.cdn_own_certificate_ids) == ["*.shop-previews.example"]
    error_message = "The zone of the previews finds it by its name."
  }
}

run "without_one_front_door_is_nobody_and_reads_nothing" {
  command = plan
  assert {
    condition     = length(azurerm_cdn_frontdoor_profile.this[0].identity) == 0 && length(azurerm_role_assignment.own_certificate) == 0 && length(azurerm_cdn_frontdoor_secret.own) == 0
    error_message = "An installation without previews stays as it was."
  }
}

run "every_name_below_a_domain_has_the_customer_s_certificate" {
  command = plan
  variables {
    zone_name           = "shop-previews.example"
    certificate_names   = ["*.shop-previews.example"]
    cdn_shared_with     = ["/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/customDomains/app-staging-example-com"]
    own_certificate_ids = { "*.shop-previews.example" = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/secrets/any-shop-previews-example" }
    records             = [{ name = "*", type = "CNAME", values = ["previews.z01.azurefd.net"] }]
    email               = null
  }
  assert {
    condition     = one(azurerm_cdn_frontdoor_custom_domain.this["*.shop-previews.example"].tls).certificate_type == "CustomerCertificate" && one(azurerm_cdn_frontdoor_custom_domain.this["*.shop-previews.example"].tls).cdn_frontdoor_secret_id == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/secrets/any-shop-previews-example"
    error_message = "Front Door does not renew a certificate of its own for a name with a star."
  }
  assert {
    condition     = azurerm_cdn_frontdoor_custom_domain.this["*.shop-previews.example"].name == "any-shop-previews-example" && azurerm_cdn_frontdoor_custom_domain.this["*.shop-previews.example"].host_name == "*.shop-previews.example"
    error_message = "A resource's name holds no star; the domain does."
  }
  assert {
    condition     = azurerm_dns_txt_record.validation["*.shop-previews.example"].name == "_dnsauth" && azurerm_dns_cname_record.this["* CNAME"].name == "*"
    error_message = "A name with a star is proved at the domain above it."
  }
}

run "a_star_without_a_certificate_is_refused" {
  command = plan
  variables {
    zone_name         = "shop-previews.example"
    certificate_names = ["*.shop-previews.example"]
    records           = []
    email             = null
  }
  expect_failures = [azurerm_cdn_frontdoor_custom_domain.this]
}

run "a_certificate_goes_with_the_call_that_makes_the_profile" {
  command = plan
  variables {
    certificate_names    = []
    cdn_own_certificates = { "*.shop-previews.example" = { key_vault_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/shop/providers/Microsoft.KeyVault/vaults/shop1-previews", name = "previews" } }
  }
  expect_failures = [azurerm_cdn_frontdoor_secret.own]
}

run "a_certificate_outside_the_zone_is_refused" {
  command = plan
  variables {
    certificate_names = ["app.example.org"]
  }
  expect_failures = [var.certificate_names]
}

run "a_malformed_mx_value_is_refused" {
  command = plan
  variables {
    records = [{ name = "@", type = "MX", values = ["mx1.example.net."] }]
  }
  expect_failures = [azurerm_dns_mx_record.this]
}

run "outputs_after_apply" {
  command = apply
  assert {
    condition     = output.name_servers == tolist(["ns1-01.azure-dns.com.", "ns2-01.azure-dns.net."]) && length(output.certificate_ids) == 2 && startswith(output.zone_id, "/subscriptions/")
    error_message = "name_servers are the zone's, for the delegation; certificate_ids are the custom domains."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
