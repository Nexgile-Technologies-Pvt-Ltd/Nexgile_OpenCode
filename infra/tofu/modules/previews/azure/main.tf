# Azure implementation of the previews module (CTL-16): an endpoint of the
# environment's Front Door profile (dns-tls/azure makes the profile and the
# custom domain for every name below the domain, whose id is certificate_id) in
# front of platform-api's Private Link Service. It passes every request on as it
# came, with the visitor's host, and keeps nothing: the route has no cache, which
# a WebSocket needs as well.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  name = "nexgile-${var.env}-previews"
  # Front Door's firewall policy names are letters and digits.
  compact = "nexgile${var.env}previews"
  # dns-tls/azure's custom domain: .../profiles/<profile>/customDomains/<name>.
  profile_id = try(regex("(?i)^(/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Cdn/profiles/[^/]+)/customDomains/[^/]+$", var.certificate_id)[0], null)
}

resource "azurerm_cdn_frontdoor_endpoint" "this" {
  name                     = local.name
  cdn_frontdoor_profile_id = local.profile_id
  tags                     = local.tags
}

resource "azurerm_cdn_frontdoor_origin_group" "api" {
  name                     = "${local.name}-api"
  cdn_frontdoor_profile_id = local.profile_id
  session_affinity_enabled = false

  # One origin: no health probe, so Front Door never marks it down by itself.
  load_balancing {}
}

# No origin_host_header: Front Door then passes the visitor's host on, by which
# platform-api knows the preview. Inside the private connection the service
# answers HTTP on port 80, as it does for the app (cdn-static-site/azure).
resource "azurerm_cdn_frontdoor_origin" "api" {
  name                           = "${local.name}-api"
  cdn_frontdoor_origin_group_id  = azurerm_cdn_frontdoor_origin_group.api.id
  enabled                        = true
  host_name                      = regex("^https://([^/:]+)", var.api_origin_url)[0]
  http_port                      = 80
  https_port                     = 443
  certificate_name_check_enabled = true
  priority                       = 1
  weight                         = 1000

  private_link {
    location               = data.azurerm_resource_group.env.location
    private_link_target_id = var.api_load_balancer.id
    request_message        = "nexgile ${var.env}: Front Door reaches the API for previews of apps"
  }

  lifecycle {
    precondition {
      condition     = can(regex("(?i)^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Network/privateLinkServices/[^/]+$", var.api_load_balancer.id))
      error_message = "On Azure, api_load_balancer is { id = the API's Private Link Service id } (api-service's load_balancer)."
    }
  }
}

resource "azurerm_cdn_frontdoor_route" "api" {
  name                            = "${local.name}-api"
  cdn_frontdoor_endpoint_id       = azurerm_cdn_frontdoor_endpoint.this.id
  cdn_frontdoor_origin_group_id   = azurerm_cdn_frontdoor_origin_group.api.id
  cdn_frontdoor_origin_ids        = [azurerm_cdn_frontdoor_origin.api.id]
  cdn_frontdoor_custom_domain_ids = [var.certificate_id]
  enabled                         = true
  patterns_to_match               = ["/*"]
  supported_protocols             = ["Http", "Https"]
  https_redirect_enabled          = true
  forwarding_protocol             = "HttpOnly"
  link_to_default_domain          = false
}

resource "azurerm_cdn_frontdoor_custom_domain_association" "this" {
  cdn_frontdoor_custom_domain_id = var.certificate_id
  cdn_frontdoor_route_ids        = [azurerm_cdn_frontdoor_route.api.id]
}

# Microsoft's list of known bad addresses, and no list of bad inputs: an app
# under work may answer on any path and take any body. How much one visitor and
# one address may ask for is platform-api's own limit.
resource "azurerm_cdn_frontdoor_firewall_policy" "this" {
  name                       = local.compact
  resource_group_name        = data.azurerm_resource_group.env.name
  sku_name                   = "Premium_AzureFrontDoor"
  enabled                    = true
  mode                       = "Prevention"
  request_body_check_enabled = false
  tags                       = local.tags

  managed_rule {
    type    = "Microsoft_BotManagerRuleSet"
    version = "1.1"
    action  = "Block"
  }
}

resource "azurerm_cdn_frontdoor_security_policy" "this" {
  name                     = local.name
  cdn_frontdoor_profile_id = local.profile_id

  security_policies {
    firewall {
      cdn_frontdoor_firewall_policy_id = azurerm_cdn_frontdoor_firewall_policy.this.id
      association {
        patterns_to_match = ["/*"]
        domain {
          cdn_frontdoor_domain_id = var.certificate_id
        }
      }
    }
  }
}

locals {
  outputs = {
    dns_records = [{ type = "CNAME", values = [azurerm_cdn_frontdoor_endpoint.this.host_name] }]
  }
}
