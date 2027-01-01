# Azure implementation of the dns-tls module (OPS-02 M2): a public Azure DNS
# zone in the environment's resource group with the contract's records
# (all_records), and managed TLS certificates.
#
# Azure has no stand-alone managed certificate service: its managed public
# certificates belong to Front Door custom domains. So this folder creates the
# environment's Front Door profile (nexgile-<env>; Premium, since
# cdn-static-site/azure reaches the sites and the API through Private Link,
# which Standard lacks) when certificate names are given, one custom domain
# per name with a Front Door managed certificate (TLS 1.2 or later), and the
# _dnsauth TXT record that validates it in the zone. certificate_ids are the
# custom domains' ids: the cdn-static-site and api-service folders route those
# domains to their origins. An environment has one profile (each one costs by the
# month): a second zone joins the first one's with cdn_shared_with.
#
# DNSSEC: the azurerm provider has no resource for Azure DNS's DNSSEC, so the
# engineer signs the zone once with `az network dns dnssec-config create`
# (docs/cloud/infrastructure.md) and adds the DS record at the parent.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  rg       = data.azurerm_resource_group.env.name
  by_key   = { for r in local.all_records : "${r.name} ${r.type}" => r }
  typed    = { for t in ["A", "AAAA", "CNAME", "TXT", "MX", "CAA", "NS"] : t => { for k, r in local.by_key : k => r if r.type == t } }
  relative = { for n in var.certificate_names : n => n == var.zone_name ? "" : trimsuffix(n, ".${var.zone_name}") }
}

resource "azurerm_dns_zone" "this" {
  name                = var.zone_name
  resource_group_name = local.rg
  tags                = local.tags
}

resource "azurerm_dns_a_record" "this" {
  for_each            = local.typed["A"]
  name                = each.value.name
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = each.value.ttl
  records             = each.value.values
  tags                = local.tags
}

resource "azurerm_dns_aaaa_record" "this" {
  for_each            = local.typed["AAAA"]
  name                = each.value.name
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = each.value.ttl
  records             = each.value.values
  tags                = local.tags
}

resource "azurerm_dns_cname_record" "this" {
  for_each            = local.typed["CNAME"]
  name                = each.value.name
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = each.value.ttl
  record              = each.value.values[0]
  tags                = local.tags

  lifecycle {
    precondition {
      condition     = length(each.value.values) == 1 && each.value.name != "@"
      error_message = "A CNAME record has one value and is never at the apex."
    }
  }
}

resource "azurerm_dns_txt_record" "this" {
  for_each            = local.typed["TXT"]
  name                = each.value.name
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = each.value.ttl
  tags                = local.tags

  dynamic "record" {
    for_each = each.value.values
    content {
      value = record.value
    }
  }
}

resource "azurerm_dns_mx_record" "this" {
  for_each            = local.typed["MX"]
  name                = each.value.name
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = each.value.ttl
  tags                = local.tags

  # Values are "<preference> <exchange>", as in a zone file.
  dynamic "record" {
    for_each = each.value.values
    content {
      preference = tonumber(split(" ", record.value)[0])
      exchange   = split(" ", record.value)[1]
    }
  }

  lifecycle {
    precondition {
      condition     = alltrue([for v in each.value.values : can(regex("^[0-9]{1,5} [a-z0-9.-]+$", v))])
      error_message = "An MX value is \"<preference> <exchange>\", for example \"10 mx.example.com.\"."
    }
  }
}

resource "azurerm_dns_caa_record" "this" {
  for_each            = local.typed["CAA"]
  name                = each.value.name
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = each.value.ttl
  tags                = local.tags

  # Values are "<flags> <tag> \"<value>\"", as in a zone file.
  dynamic "record" {
    for_each = each.value.values
    content {
      flags = tonumber(regex("^([0-9]+) ([a-z]+) \"?([^\"]*)\"?$", record.value)[0])
      tag   = regex("^([0-9]+) ([a-z]+) \"?([^\"]*)\"?$", record.value)[1]
      value = regex("^([0-9]+) ([a-z]+) \"?([^\"]*)\"?$", record.value)[2]
    }
  }

  lifecycle {
    precondition {
      condition     = alltrue([for v in each.value.values : can(regex("^([0-9]+) ([a-z]+) \"?([^\"]*)\"?$", v))])
      error_message = "A CAA value is \"<flags> <tag> \\\"<value>\\\"\", for example \"0 issue \\\"digicert.com\\\"\"."
    }
  }
}

resource "azurerm_dns_ns_record" "this" {
  for_each            = local.typed["NS"]
  name                = each.value.name
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = each.value.ttl
  records             = each.value.values
  tags                = local.tags
}

resource "azurerm_cdn_frontdoor_profile" "this" {
  count               = length(var.certificate_names) > 0 && length(var.cdn_shared_with) == 0 ? 1 : 0
  name                = "nexgile-${var.env}"
  resource_group_name = local.rg
  sku_name            = "Premium_AzureFrontDoor"
  tags                = local.tags
}

resource "azurerm_cdn_frontdoor_custom_domain" "this" {
  for_each                 = toset(var.certificate_names)
  name                     = replace(each.key, ".", "-")
  cdn_frontdoor_profile_id = length(var.cdn_shared_with) == 0 ? azurerm_cdn_frontdoor_profile.this[0].id : split("/customDomains/", var.cdn_shared_with[0])[0]
  dns_zone_id              = azurerm_dns_zone.this.id
  host_name                = each.key

  tls {
    certificate_type = "ManagedCertificate"
    minimum_version  = "TLS12"
  }
}

resource "azurerm_dns_txt_record" "validation" {
  for_each            = toset(var.certificate_names)
  name                = local.relative[each.key] == "" ? "_dnsauth" : "_dnsauth.${local.relative[each.key]}"
  zone_name           = azurerm_dns_zone.this.name
  resource_group_name = local.rg
  ttl                 = 3600
  tags                = local.tags

  record {
    value = azurerm_cdn_frontdoor_custom_domain.this[each.key].validation_token
  }
}

locals {
  outputs = {
    zone_id         = azurerm_dns_zone.this.id
    name_servers    = sort(tolist(azurerm_dns_zone.this.name_servers))
    certificate_ids = { for n in var.certificate_names : n => azurerm_cdn_frontdoor_custom_domain.this[n].id }
  }
}
