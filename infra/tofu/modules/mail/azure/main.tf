# Azure Communication Services Email for the mail module (CTL-10): the domain as
# a sender with the records Azure checks. The association that lets the domain
# send is refused until a person pressed Verify for it (or ran `az communication
# email domain initiate-verification`), and the SMTP user is made by a person
# (docs/cloud/single-customer.md).

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

resource "azurerm_email_communication_service" "this" {
  name                = "nexgile-${var.env}-mail"
  resource_group_name = data.azurerm_resource_group.env.name
  data_location       = var.data_location
  tags                = local.tags
}

resource "azurerm_email_communication_service_domain" "this" {
  name                             = var.domain
  email_service_id                 = azurerm_email_communication_service.this.id
  domain_management                = "CustomerManaged"
  user_engagement_tracking_enabled = false
  tags                             = local.tags
}

locals {
  records = azurerm_email_communication_service_domain.this.verification_records[0]
  # A domain has one TXT record set at its name, with the proof that it is ours
  # and SPF. Azure names a key's record with or without the domain behind it.
  key_name = { for k in ["dkim", "dkim2"] : k => "${trimsuffix(trimsuffix(local.records[k][0].name, ".${var.domain}"), ".")}${local.name == "@" ? "" : ".${local.name}"}" }
}

resource "azurerm_dns_txt_record" "domain" {
  name                = local.name
  zone_name           = var.zone_name
  resource_group_name = data.azurerm_resource_group.env.name
  ttl                 = 300
  tags                = local.tags
  record {
    value = local.records.domain[0].value
  }
  record {
    value = local.records.spf[0].value
  }
}

resource "azurerm_dns_cname_record" "dkim" {
  for_each            = toset(["dkim", "dkim2"])
  name                = local.key_name[each.key]
  zone_name           = var.zone_name
  resource_group_name = data.azurerm_resource_group.env.name
  ttl                 = 300
  record              = local.records[each.key][0].value
  tags                = local.tags
}

resource "azurerm_dns_txt_record" "dmarc" {
  name                = local.below["_dmarc"]
  zone_name           = var.zone_name
  resource_group_name = data.azurerm_resource_group.env.name
  ttl                 = 300
  tags                = local.tags
  record {
    value = local.dmarc
  }
}

resource "azurerm_communication_service" "this" {
  name                = "nexgile-${var.env}-messages"
  resource_group_name = data.azurerm_resource_group.env.name
  data_location       = var.data_location
  tags                = local.tags
}

resource "azurerm_communication_service_email_domain_association" "this" {
  communication_service_id = azurerm_communication_service.this.id
  email_service_domain_id  = azurerm_email_communication_service_domain.this.id
  depends_on               = [azurerm_dns_txt_record.domain, azurerm_dns_cname_record.dkim]
}

locals {
  outputs = {
    smtp_host = "smtp.azurecomm.net"
  }
}
