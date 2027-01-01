# Tests of the Azure previews folder (CTL-16) on a mocked provider: no
# subscription.

mock_provider "azurerm" {
  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12"
      location = "germanywestcentral"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_endpoint" {
    defaults = {
      id        = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/afdEndpoints/nexgile-custabc12-previews"
      host_name = "nexgile-custabc12-previews-a1b2c3d4e5f6a7b8.z01.azurefd.net"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_origin_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/originGroups/nexgile-custabc12-previews-api"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_origin" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/originGroups/nexgile-custabc12-previews-api/origins/nexgile-custabc12-previews-api"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_route" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/afdEndpoints/nexgile-custabc12-previews/routes/nexgile-custabc12-previews-api"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_firewall_policy" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Network/frontDoorWebApplicationFirewallPolicies/nexgilecustabc12previews"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_security_policy" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/securityPolicies/nexgile-custabc12-previews"
    }
  }
}

variables {
  env               = "custabc12"
  domain            = "shop-previews.example"
  certificate_id    = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/customDomains/any-shop-previews-example"
  api_origin_url    = "https://api-origin.nexgile.shop.example"
  api_load_balancer = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Network/privateLinkServices/nexgile-custabc12-api" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "it_answers_for_every_name_below_the_domain_and_for_no_other" {
  command = apply
  assert {
    condition     = azurerm_cdn_frontdoor_route.api.cdn_frontdoor_custom_domain_ids == toset([var.certificate_id]) && !azurerm_cdn_frontdoor_route.api.link_to_default_domain
    error_message = "The names below the domain, and not Front Door's own name."
  }
  assert {
    condition     = output.dns_records == [{ type = "CNAME", values = ["nexgile-custabc12-previews-a1b2c3d4e5f6a7b8.z01.azurefd.net"] }]
    error_message = "The zone's record with the star leads to this endpoint."
  }
  assert {
    condition     = azurerm_cdn_frontdoor_endpoint.this.cdn_frontdoor_profile_id == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12"
    error_message = "In the installation's one Front Door profile: each one costs by the month."
  }
}

run "a_request_arrives_at_the_platform_as_the_visitor_sent_it" {
  command = plan
  assert {
    condition     = azurerm_cdn_frontdoor_origin.api.origin_host_header == null
    error_message = "The platform knows a preview by the host that the visitor wrote, so no other one is set."
  }
  assert {
    condition     = azurerm_cdn_frontdoor_route.api.patterns_to_match == tolist(["/*"]) && azurerm_cdn_frontdoor_route.api.cdn_frontdoor_rule_set_ids == null
    error_message = "Every path of an app goes the same way, and no rule changes it."
  }
}

run "nothing_that_an_app_answers_is_kept" {
  command = plan
  assert {
    condition     = length(azurerm_cdn_frontdoor_route.api.cache) == 0
    error_message = "What an app answers is one person's, and Front Door opens no WebSocket on a route with a cache."
  }
  assert {
    condition     = azurerm_cdn_frontdoor_route.api.https_redirect_enabled
    error_message = "HTTP is sent to HTTPS."
  }
}

run "the_platform_is_reached_inside_the_network" {
  command = plan
  assert {
    condition     = azurerm_cdn_frontdoor_origin.api.private_link[0].private_link_target_id == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Network/privateLinkServices/nexgile-custabc12-api" && azurerm_cdn_frontdoor_route.api.forwarding_protocol == "HttpOnly"
    error_message = "Through the platform's Private Link Service, which answers HTTP inside the private connection, and never over the internet."
  }
}

run "known_bad_addresses_are_kept_out_and_no_request_of_an_app_is" {
  command = plan
  assert {
    condition     = [for r in azurerm_cdn_frontdoor_firewall_policy.this.managed_rule : r.type] == ["Microsoft_BotManagerRuleSet"] && azurerm_cdn_frontdoor_firewall_policy.this.mode == "Prevention"
    error_message = "The list of bad addresses alone: a list of bad inputs would refuse what an app under work takes."
  }
}

run "a_load_balancer_instead_of_the_private_link_service_is_refused" {
  command = plan
  variables {
    api_load_balancer = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Network/loadBalancers/kubernetes-internal" }
  }
  expect_failures = [azurerm_cdn_frontdoor_origin.api]
}

run "the_first_apply_knows_no_id_yet" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
