# Tests of the Azure mail folder (CTL-10) on a mocked provider: no account.

mock_provider "azurerm" {
  mock_data "azurerm_resource_group" {
    defaults = { location = "germanywestcentral" }
  }
  mock_resource "azurerm_email_communication_service" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Communication/emailServices/nexgile-custabc12-mail"
    }
  }
  mock_resource "azurerm_email_communication_service_domain" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Communication/emailServices/nexgile-custabc12-mail/domains/mail.nexgile.shop.example"
      verification_records = [{
        domain = [{ name = "mail.nexgile.shop.example", type = "TXT", ttl = 3600, value = "ms-domain-verification=11111111-1111-1111-1111-111111111111" }]
        spf    = [{ name = "mail.nexgile.shop.example", type = "TXT", ttl = 3600, value = "v=spf1 include:spf.protection.outlook.com -all" }]
        dkim   = [{ name = "selector1-azurecomm-prod-net._domainkey", type = "CNAME", ttl = 3600, value = "selector1-azurecomm-prod-net._domainkey.azurecomm.net" }]
        dkim2  = [{ name = "selector2-azurecomm-prod-net._domainkey.mail.nexgile.shop.example", type = "CNAME", ttl = 3600, value = "selector2-azurecomm-prod-net._domainkey.azurecomm.net" }]
        dmarc  = []
      }]
    }
  }
  mock_resource "azurerm_communication_service" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Communication/communicationServices/nexgile-custabc12-messages"
    }
  }
}

variables {
  env           = "custabc12"
  domain        = "mail.nexgile.shop.example"
  zone_name     = "nexgile.shop.example"
  zone_id       = "zone"
  data_location = "Europe"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "the_domain_is_the_customer_s_and_nobody_is_followed" {
  command = plan
  assert {
    condition     = azurerm_email_communication_service_domain.this.domain_management == "CustomerManaged" && !azurerm_email_communication_service_domain.this.user_engagement_tracking_enabled
    error_message = "Email comes from the installation's own domain, and no reader is followed by pictures or links."
  }
  assert {
    condition     = azurerm_email_communication_service.this.data_location == "Europe" && azurerm_communication_service.this.data_location == "Europe"
    error_message = "What the mail service keeps stays where the installation is."
  }
}

run "the_records_that_azure_checks_stand_in_the_zone" {
  command = apply
  assert {
    condition     = azurerm_dns_txt_record.domain.name == "mail" && toset([for r in azurerm_dns_txt_record.domain.record : r.value]) == toset(["ms-domain-verification=11111111-1111-1111-1111-111111111111", "v=spf1 include:spf.protection.outlook.com -all"])
    error_message = "The proof that the domain is ours and SPF share the domain's one TXT record set."
  }
  assert {
    condition     = azurerm_dns_cname_record.dkim["dkim"].name == "selector1-azurecomm-prod-net._domainkey.mail" && azurerm_dns_cname_record.dkim["dkim2"].name == "selector2-azurecomm-prod-net._domainkey.mail"
    error_message = "The keys' names stand inside the zone, whether Azure writes the domain behind them or not."
  }
  assert {
    condition     = azurerm_dns_txt_record.dmarc.name == "_dmarc.mail" && output.smtp_host == "smtp.azurecomm.net"
    error_message = "DMARC stands beside the domain that sends."
  }
}

run "plans_with_a_zone_that_exists_only_after_apply" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
