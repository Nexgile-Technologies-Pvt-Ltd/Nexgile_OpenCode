# Tests of the Azure cdn-static-site folder (OPS-02 M2) on a mocked provider:
# no subscription. The web, frames and not-a-table _headers.json fixtures are
# the AWS folder's (the web build's own builders); the others hold what Front
# Door's rules cannot carry. scripts/__tests__/cdn-frontdoor.test.ts replays
# the rule set against web:serve.

mock_provider "azurerm" {
  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging"
      location = "eastus2"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_endpoint" {
    defaults = {
      id        = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/afdEndpoints/nexgile-staging-web-static"
      host_name = "nexgile-staging-web-static-a1b2c3d4e5f6a7b8.z01.azurefd.net"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_origin_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/originGroups/nexgile-staging-web-static-site"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_origin" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/originGroups/nexgile-staging-web-static-site/origins/nexgile-staging-web-static-site"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_rule_set" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/ruleSets/nexgilestagingwebstatic"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_rule" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/ruleSets/nexgilestagingwebstatic/rules/root"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_route" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/afdEndpoints/nexgile-staging-web-static/routes/nexgile-staging-web-static-site"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_firewall_policy" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/frontDoorWebApplicationFirewallPolicies/nexgilestagingwebstatic"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_security_policy" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/securityPolicies/nexgile-staging-web-static"
    }
  }
}

variables {
  env            = "staging"
  bucket         = "web-static"
  bucket_name    = "nexgile-staging-web-static"
  origin         = { host = "nexgilestagingwsa1b2c.z13.web.core.windows.net", private_link_target_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Storage/storageAccounts/nexgilestagingwsa1b2c" }
  host_name      = "app.staging.example.com"
  certificate_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging/customDomains/app-staging-example-com"
  headers_file   = "tests/fixtures/web/_headers.json"
  api_origin_url = "https://platform-api.nexgile-staging.svc.cluster.local"
  api_load_balancer = {
    id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging-nodes/providers/Microsoft.Network/privateLinkServices/nexgile-staging-platform-api"
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_site_is_read_over_private_link" {
  command = plan

  assert {
    condition     = azurerm_cdn_frontdoor_endpoint.this.name == "nexgile-staging-web-static" && azurerm_cdn_frontdoor_endpoint.this.cdn_frontdoor_profile_id == "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Cdn/profiles/nexgile-staging"
    error_message = "The endpoint is in the profile of host_name's custom domain (dns-tls/azure's)."
  }
  assert {
    condition = (
      azurerm_cdn_frontdoor_origin.site.host_name == "nexgilestagingwsa1b2c.z13.web.core.windows.net" &&
      azurerm_cdn_frontdoor_origin.site.origin_host_header == "nexgilestagingwsa1b2c.z13.web.core.windows.net" &&
      azurerm_cdn_frontdoor_origin.site.certificate_name_check_enabled && azurerm_cdn_frontdoor_origin.site.https_port == 443
    )
    error_message = "The origin is the site's website host, over HTTPS with its certificate checked."
  }
  assert {
    condition     = one(azurerm_cdn_frontdoor_origin.site.private_link).private_link_target_id == var.origin.private_link_target_id && one(azurerm_cdn_frontdoor_origin.site.private_link).target_type == "web" && one(azurerm_cdn_frontdoor_origin.site.private_link).location == "eastus2"
    error_message = "Front Door reaches the site's website (sub-resource web) through Private Link, in the account's region."
  }
  assert {
    condition     = length(azurerm_cdn_frontdoor_origin_group.site.health_probe) == 0
    error_message = "One origin: no health probe, so Front Door never marks it down by itself."
  }
  assert {
    condition = (
      azurerm_cdn_frontdoor_route.site.patterns_to_match == tolist(["/*", "/.well-known/security.txt"]) &&
      azurerm_cdn_frontdoor_route.site.forwarding_protocol == "HttpsOnly" && azurerm_cdn_frontdoor_route.site.https_redirect_enabled &&
      azurerm_cdn_frontdoor_route.site.supported_protocols == toset(["Http", "Https"]) && !azurerm_cdn_frontdoor_route.site.link_to_default_domain &&
      azurerm_cdn_frontdoor_route.site.cdn_frontdoor_custom_domain_ids == toset([var.certificate_id])
    )
    error_message = "The site answers every path on host_name alone (with RFC 9116's file, which the API's /.well-known/* leaves to it), HTTPS only, http:// redirected."
  }
  assert {
    condition     = one(azurerm_cdn_frontdoor_route.site.cache).query_string_caching_behavior == "IgnoreQueryString" && one(azurerm_cdn_frontdoor_route.site.cache).compression_enabled
    error_message = "The site's files are cached and compressed, the query string left out of the key."
  }
  assert {
    condition     = azurerm_cdn_frontdoor_rule_set.site.name == "nexgilestagingwebstatic" && azurerm_cdn_frontdoor_firewall_policy.this.name == "nexgilestagingwebstatic"
    error_message = "Rule set and firewall policy names are letters and digits."
  }
}

run "the_api_is_reached_through_its_private_link_service_uncached" {
  command = plan

  assert {
    condition = (
      azurerm_cdn_frontdoor_origin.route["route-0"].host_name == "platform-api.nexgile-staging.svc.cluster.local" &&
      azurerm_cdn_frontdoor_origin.route["route-0"].http_port == 80 &&
      one(azurerm_cdn_frontdoor_origin.route["route-0"].private_link).private_link_target_id == var.api_load_balancer.id &&
      one(azurerm_cdn_frontdoor_origin.route["route-0"].private_link).target_type == null
    )
    error_message = "The API is its Private Link Service, on port 80 inside the private connection."
  }
  assert {
    condition = (
      azurerm_cdn_frontdoor_route.route["route-0"].patterns_to_match == tolist(["/api/*", "/mcp", "/.well-known/*"]) &&
      azurerm_cdn_frontdoor_route.route["route-0"].forwarding_protocol == "HttpOnly" &&
      length(azurerm_cdn_frontdoor_route.route["route-0"].cache) == 0 &&
      azurerm_cdn_frontdoor_route.route["route-0"].cdn_frontdoor_rule_set_ids == null
    )
    error_message = "The API's paths go to it uncached (WebSockets need that too), with no rule of the site's."
  }
  assert {
    condition     = length(azurerm_cdn_frontdoor_custom_domain_association.this.cdn_frontdoor_route_ids) == 2
    error_message = "host_name's custom domain is associated with the site's route and the API's."
  }
}

run "a_path_route_keeps_its_origin_s_port_and_path" {
  command = plan
  variables {
    path_routes = [{ path_pattern = "/hooks/*", origin_url = "https://hooks.staging.example.com:8443/in/" }]
  }

  assert {
    condition = (
      azurerm_cdn_frontdoor_origin.route["route-1"].host_name == "hooks.staging.example.com" && azurerm_cdn_frontdoor_origin.route["route-1"].https_port == 8443 &&
      length(azurerm_cdn_frontdoor_origin.route["route-1"].private_link) == 0 &&
      azurerm_cdn_frontdoor_route.route["route-1"].cdn_frontdoor_origin_path == "/in" && azurerm_cdn_frontdoor_route.route["route-1"].forwarding_protocol == "HttpsOnly" &&
      azurerm_cdn_frontdoor_route.route["route-1"].patterns_to_match == tolist(["/hooks/*"])
    )
    error_message = "A route over the internet keeps its origin's port and path, over HTTPS."
  }
}

run "the_rules_follow_web_serve" {
  command = plan

  assert {
    condition     = tolist([for k in sort(keys(azurerm_cdn_frontdoor_rule.site)) : azurerm_cdn_frontdoor_rule.site[k].order]) == range(1, length(azurerm_cdn_frontdoor_rule.site) + 1)
    error_message = "The rules run in the order local.rules lists them."
  }
  assert {
    condition     = alltrue([for r in azurerm_cdn_frontdoor_rule.site : r.behaviour_on_match == "Continue"])
    error_message = "No rule stops the others: the rewrites and classes never overlap."
  }
  assert {
    condition = (
      one([for r in azurerm_cdn_frontdoor_rule.site : one(one(r.actions).url_rewrite).destination_path if r.name == "root"]) == "/index.html" &&
      one([for r in azurerm_cdn_frontdoor_rule.site : one(one(r.actions).url_rewrite).destination_path if r.name == "shell"]) == "/index.html" &&
      length([for r in azurerm_cdn_frontdoor_rule.site : r if startswith(r.name, "refused") && one(one(r.actions).url_rewrite).destination_path == "/.nexgile-refused"]) == 8
    )
    error_message = "/ and shell routes get index.html; build files, source maps, dot paths, backslashes, NULs and undecodable paths a name no deploy writes."
  }
  assert {
    condition     = one([for r in azurerm_cdn_frontdoor_rule.site : one(one(one(r.actions).route_configuration_override).caching).duration if length(one(r.actions).route_configuration_override) > 0 && try(one(one(r.conditions).request_path).values == tolist(["assets/"]), false)]) == "365.00:00:00"
    error_message = "Hashed /assets/* files are kept a year at the edge."
  }
  assert {
    condition     = alltrue([for r in azurerm_cdn_frontdoor_rule.site : length(one(r.actions).url_rewrite) + length(one(r.actions).route_configuration_override) + length(one(r.actions).modify_response_header) <= 5])
    error_message = "A Front Door rule takes at most five actions."
  }
  assert {
    condition     = length([for r in azurerm_cdn_frontdoor_rule.site : r if r.name == "removed"]) == 0
    error_message = "web-static removes no header."
  }
}

run "the_frames_origin_serves_its_files_only_without_cookies" {
  command = plan
  variables {
    bucket            = "web-frames"
    bucket_name       = "nexgile-staging-web-frames"
    host_name         = "frames.staging.example-frames.com"
    headers_file      = "tests/fixtures/frames/_headers.json"
    api_origin_url    = null
    api_load_balancer = null
    frames_only       = true
  }

  assert {
    condition     = one([for r in azurerm_cdn_frontdoor_rule.site : one(one(r.actions).url_rewrite).destination_path if r.name == "root"]) == "/frame.html" && length([for r in azurerm_cdn_frontdoor_rule.site : r if r.name == "shell"]) == 0
    error_message = "/ is frame.html, and nothing else falls back to a document."
  }
  assert {
    condition     = one([for r in azurerm_cdn_frontdoor_rule.site : [for h in one(r.actions).modify_response_header : "${h.operator} ${h.header_name}"] if r.name == "removed"]) == ["Delete Set-Cookie"] && length(one([for r in azurerm_cdn_frontdoor_rule.site : r.conditions if r.name == "removed"])) == 0
    error_message = "The frames host removes Set-Cookie from every answer (WEB-13)."
  }
  assert {
    condition     = length(azurerm_cdn_frontdoor_route.route) == 0 && azurerm_cdn_frontdoor_route.site.patterns_to_match == tolist(["/*"]) && length(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule) == 0
    error_message = "The frames host routes nothing to another origin."
  }
}

run "ops_13_edge_in_the_firewall" {
  command = plan
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24", "2001:db8::/32"] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition = (
      azurerm_cdn_frontdoor_firewall_policy.this.mode == "Prevention" && azurerm_cdn_frontdoor_firewall_policy.this.sku_name == "Premium_AzureFrontDoor" &&
      azurerm_cdn_frontdoor_firewall_policy.this.custom_block_response_status_code == null
    )
    error_message = "The policy blocks, and keeps Front Door's own answers: 403, and 429 for a rate-limit block."
  }
  assert {
    condition     = { for m in azurerm_cdn_frontdoor_firewall_policy.this.managed_rule : m.type => "${m.version} ${m.action}" } == { Microsoft_BotManagerRuleSet = "1.1 Block", Microsoft_DefaultRuleSet = "2.2 Log" }
    error_message = "Microsoft's bot rules block; its default rule set only logs."
  }
  assert {
    condition = (
      one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).type == "RateLimitRule" && one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).action == "Block" &&
      one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).rate_limit_threshold == 1200 && one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).rate_limit_duration_in_minutes == 1
    )
    error_message = "OPS-13: 1,200 requests a minute per client address."
  }
  assert {
    condition     = one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).match_condition[0].match_variable == "RequestUri" && one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).match_condition[0].match_values == tolist(["^(https?://[^/]+)?/(api/|mcp([?#]|$)|\\.well-known/)"])
    error_message = "The limit counts the API's paths: /api/*, /mcp and /.well-known/*."
  }
  assert {
    condition = (
      one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).match_condition[1].match_variable == "SocketAddr" &&
      one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).match_condition[1].negation_condition &&
      one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).match_condition[1].match_values == tolist(["198.51.100.0/24", "2001:db8::/32"])
    )
    error_message = "The exempt ranges, by the connection's own address (which X-Forwarded-For cannot forge), skip the limit."
  }
  assert {
    condition = (
      one(one(azurerm_cdn_frontdoor_security_policy.this.security_policies).firewall).cdn_frontdoor_firewall_policy_id == azurerm_cdn_frontdoor_firewall_policy.this.id &&
      one(one(one(azurerm_cdn_frontdoor_security_policy.this.security_policies).firewall).association).domain[0].cdn_frontdoor_domain_id == var.certificate_id &&
      one(one(one(azurerm_cdn_frontdoor_security_policy.this.security_policies).firewall).association).patterns_to_match == tolist(["/*"])
    )
    error_message = "The firewall guards every path of host_name."
  }
}

run "production_exempts_nobody" {
  command = plan
  variables {
    env = "production"
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition     = length(one(azurerm_cdn_frontdoor_firewall_policy.this.custom_rule).match_condition) == 1
    error_message = "Without exempt ranges the limit applies to every address."
  }
}

run "a_rate_limit_status_front_door_cannot_send_is_refused" {
  command = plan
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 403, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }
  expect_failures = [azurerm_cdn_frontdoor_firewall_policy.this]
}

run "tls_1_3_is_refused" {
  command = plan
  variables {
    minimum_tls_version = "1.3"
  }
  expect_failures = [azurerm_cdn_frontdoor_endpoint.this]
}

run "an_origin_without_its_storage_account_is_refused" {
  command = plan
  variables {
    origin = { host = "nexgilestagingwsa1b2c.z13.web.core.windows.net" }
  }
  expect_failures = [azurerm_cdn_frontdoor_origin.site]
}

run "an_api_load_balancer_that_is_not_a_private_link_service_is_refused" {
  command = plan
  variables {
    api_load_balancer = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.Network/loadBalancers/kubernetes-internal" }
  }
  expect_failures = [azurerm_cdn_frontdoor_origin.route["route-0"]]
}

run "a_headers_file_that_is_not_a_table_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/not-a-table/_headers.json"
  }
  expect_failures = [azurerm_cdn_frontdoor_rule_set.site]
}

run "a_header_pattern_front_door_cannot_match_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/glob/_headers.json"
  }
  expect_failures = [azurerm_cdn_frontdoor_rule_set.site]
}

run "a_header_longer_than_front_door_takes_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/long/_headers.json"
  }
  expect_failures = [azurerm_cdn_frontdoor_rule_set.site]
}

run "braces_in_a_header_are_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/braces/_headers.json"
  }
  expect_failures = [azurerm_cdn_frontdoor_rule_set.site]
}

run "a_header_front_door_keeps_for_itself_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/reserved/_headers.json"
  }
  expect_failures = [azurerm_cdn_frontdoor_rule_set.site]
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.cdn_host_name == "nexgile-staging-web-static-a1b2c3d4e5f6a7b8.z01.azurefd.net"
    error_message = "cdn_host_name is the endpoint's host name."
  }
  assert {
    condition     = output.dns_records == [{ type = "CNAME", values = ["nexgile-staging-web-static-a1b2c3d4e5f6a7b8.z01.azurefd.net"] }]
    error_message = "host_name is a CNAME to the endpoint."
  }
  assert {
    condition     = output.default_document == "index.html" && output.fallback_document == "index.html" && output.minimum_tls_version == "1.2"
    error_message = "The contract's outputs pass through."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
