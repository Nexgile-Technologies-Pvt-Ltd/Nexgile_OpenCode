# Tests of the Oracle Cloud cdn-static-site folder (OPS-02 M2) on a mocked
# provider. Every plan here stops at terraform_data.site_origin, which refuses
# the site until #416 decides what reads the bucket on OCI, so every run
# expects that failure; OpenTofu still plans and checks the rest of the edge.

mock_provider "oci" {
  mock_data "oci_core_vcns" {
    defaults = {
      virtual_networks = [{
        id                 = "ocid1.vcn.oc1.iad.vcn", display_name = "nexgile-staging", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", cidr_block = "10.20.0.0/16", state = "AVAILABLE",
        byoipv6cidr_blocks = [], byoipv6cidr_details = [], cidr_blocks = ["10.20.0.0/16"], default_dhcp_options_id = "", default_route_table_id = "", default_security_list_id = "", defined_tags = {}, dns_label = "",
        freeform_tags      = {}, ipv6cidr_blocks = [], ipv6private_cidr_blocks = [], is_ipv6enabled = false, is_oracle_gua_allocation_enabled = false, security_attributes = {}, time_created = "", vcn_domain_name = "",
      }]
    }
  }
  # network/oci's public subnets, listed out of order.
  mock_data "oci_core_subnets" {
    defaults = {
      subnets = [
        {
          id                    = "ocid1.subnet.oc1.iad.publicb", display_name = "nexgile-staging-public-b", vcn_id = "ocid1.vcn.oc1.iad.vcn", cidr_block = "10.20.112.0/20", prohibit_public_ip_on_vnic = false, state = "AVAILABLE",
          availability_domain   = "", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", defined_tags = {}, dhcp_options_id = "", dns_label = "", freeform_tags = {}, ipv4cidr_blocks = [], ipv6cidr_block = "", ipv6cidr_blocks = [],
          ipv6virtual_router_ip = "", prohibit_internet_ingress = false, route_table_id = "", security_list_ids = [], subnet_domain_name = "", time_created = "", virtual_router_ip = "", virtual_router_mac = "",
        },
        {
          id                    = "ocid1.subnet.oc1.iad.publica", display_name = "nexgile-staging-public-a", vcn_id = "ocid1.vcn.oc1.iad.vcn", cidr_block = "10.20.96.0/20", prohibit_public_ip_on_vnic = false, state = "AVAILABLE",
          availability_domain   = "", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", defined_tags = {}, dhcp_options_id = "", dns_label = "", freeform_tags = {}, ipv4cidr_blocks = [], ipv6cidr_block = "", ipv6cidr_blocks = [],
          ipv6virtual_router_ip = "", prohibit_internet_ingress = false, route_table_id = "", security_list_ids = [], subnet_domain_name = "", time_created = "", virtual_router_ip = "", virtual_router_mac = "",
        },
      ]
    }
  }
  # api-service/oci's private load balancer, in its own group.
  mock_data "oci_load_balancer_load_balancers" {
    defaults = {
      load_balancers = [{
        id                 = "ocid1.loadbalancer.oc1.iad.api", display_name = "nexgile-staging-platform-api", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", is_private = true, state = "ACTIVE",
        ip_address_details = [{ ip_address = "10.20.32.10", is_public = false, reserved_ip = [] }], network_security_group_ids = ["ocid1.networksecuritygroup.oc1.iad.apilb"],
        defined_tags       = {}, freeform_tags = {}, ip_addresses = [], ip_mode = "IPV4", ipv6subnet_cidr = "", is_delete_protection_enabled = false, is_request_id_enabled = false, request_id_header = "",
        reserved_ips       = [], security_attributes = {}, shape = "flexible", shape_details = [], subnet_ids = [], system_tags = {}, time_created = "",
      }]
    }
  }
  mock_resource "oci_core_public_ip" {
    defaults = {
      id         = "ocid1.publicip.oc1.iad.cdn"
      ip_address = "203.0.113.10"
    }
  }
  mock_resource "oci_core_network_security_group" {
    defaults = {
      id = "ocid1.networksecuritygroup.oc1.iad.cdn"
    }
  }
  mock_resource "oci_load_balancer_load_balancer" {
    defaults = {
      id = "ocid1.loadbalancer.oc1.iad.cdn"
    }
  }
  mock_resource "oci_waf_web_app_firewall_policy" {
    defaults = {
      id = "ocid1.webappfirewallpolicy.oc1.iad.cdn"
    }
  }
  mock_resource "oci_logging_log_group" {
    defaults = {
      id = "ocid1.loggroup.oc1.iad.cdn"
    }
  }
}

variables {
  env            = "staging"
  bucket         = "web-static"
  bucket_name    = "nexgile-staging-web-static"
  origin         = { host = "objectstorage.us-ashburn-1.oraclecloud.com" }
  host_name      = "app.staging.example.com"
  certificate_id = "ocid1.certificate.oc1.iad.app"
  # Never read on OCI until the site has a reader (#416).
  headers_file      = "apps/web/dist/_headers.json"
  api_origin_url    = "https://api-origin.staging.example.com"
  api_load_balancer = { id = "ocid1.loadbalancer.oc1.iad.api" }
  api_edge = {
    rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24", "2001:db8::/32"] }
    max_body   = { bytes = 52428800, status = 413 }
  }
  oci = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [data.oci_core_vcns.env, terraform_data.site_origin]
}

run "the_site_is_refused_until_416_decides_what_reads_the_bucket" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = oci_load_balancer_backend_set.site.name == "site" && alltrue([for b in oci_load_balancer_backend.api : b.backendset_name == "api"])
    error_message = "Nothing joins the site backend set until a reader does."
  }
  assert {
    condition     = output.default_document == "index.html" && output.fallback_document == "index.html" && output.document_cache_control == "no-cache" && output.cache_rules[0].cache_control == "public, max-age=31536000, immutable"
    error_message = "The contract's documents and cache rules stay what the reader must serve."
  }
}

run "an_origin_that_is_not_object_storage_is_refused_too" {
  command = plan
  variables {
    origin = { host = "web.staging.example.com" }
  }
  expect_failures = [terraform_data.site_origin]
}

run "a_public_load_balancer_on_a_reserved_address" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = !oci_load_balancer_load_balancer.this.is_private && oci_load_balancer_load_balancer.this.subnet_ids == tolist(["ocid1.subnet.oc1.iad.publica"]) && oci_load_balancer_load_balancer.this.network_security_group_ids == toset(["ocid1.networksecuritygroup.oc1.iad.cdn"])
    error_message = "A public load balancer in the first public subnet by name, in its own group."
  }
  assert {
    condition     = one(oci_load_balancer_load_balancer.this.reserved_ips).id == "ocid1.publicip.oc1.iad.cdn" && oci_core_public_ip.this.lifetime == "RESERVED" && oci_core_public_ip.this.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging"
    error_message = "On a reserved address, which outlives the load balancer and keeps the DNS record."
  }
  assert {
    condition     = oci_load_balancer_load_balancer.this.display_name == "nexgile-staging-web-static" && oci_load_balancer_load_balancer.this.shape == "flexible" && one(oci_load_balancer_load_balancer.this.shape_details).minimum_bandwidth_in_mbps == 10 && one(oci_load_balancer_load_balancer.this.shape_details).maximum_bandwidth_in_mbps == 400 && !oci_load_balancer_load_balancer.this.is_delete_protection_enabled
    error_message = "A flexible shape from 10 to 400 Mbps; staging's may be deleted."
  }
  assert {
    condition     = data.oci_core_vcns.env.display_name == "nexgile-staging" && data.oci_core_subnets.public.vcn_id == "ocid1.vcn.oc1.iad.vcn"
    error_message = "network/oci's network and its public subnets, by name."
  }
  assert {
    condition     = oci_load_balancer_load_balancer.this.freeform_tags["nexgile_service"] == "web-static" && oci_load_balancer_load_balancer.this.freeform_tags["nexgile_cost-center"] == "cloud" && oci_core_public_ip.this.freeform_tags["nexgile_env"] == "staging"
    error_message = "The edge carries the tags."
  }
}

run "https_only_with_the_hosts_certificate" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition = (
      oci_load_balancer_listener.https.port == 443 &&
      one(oci_load_balancer_listener.https.ssl_configuration).certificate_ids == tolist(["ocid1.certificate.oc1.iad.app"]) &&
      one(oci_load_balancer_listener.https.ssl_configuration).protocols == tolist(["TLSv1.2", "TLSv1.3"]) &&
      one(oci_load_balancer_listener.https.ssl_configuration).cipher_suite_name == "oci-tls-12-13-ssl-cipher-suite-v3" &&
      one(oci_load_balancer_listener.https.ssl_configuration).server_order_preference == "ENABLED"
    )
    error_message = "HTTPS with host_name's certificate, TLS 1.2 and 1.3, forward-secret AEAD ciphers only, the server's order."
  }
  assert {
    condition     = oci_load_balancer_listener.http.port == 80 && oci_load_balancer_listener.http.rule_set_names == tolist(["redirect_https"]) && length(oci_load_balancer_listener.http.ssl_configuration) == 0
    error_message = "Port 80 only redirects."
  }
  assert {
    condition = alltrue([for i in oci_load_balancer_rule_set.redirect_https.items : (
      i.action == "REDIRECT" && i.response_code == 301 &&
      one(i.redirect_uri).protocol == "HTTPS" && one(i.redirect_uri).port == 443 && one(i.redirect_uri).host == "{host}" && one(i.redirect_uri).path == "{path}" && one(i.redirect_uri).query == "{query}" &&
      one(i.conditions).attribute_name == "PATH" && one(i.conditions).attribute_value == "/" && one(i.conditions).operator == "PREFIX_MATCH"
    )]) && length(oci_load_balancer_rule_set.redirect_https.items) == 1
    error_message = "Every http:// path is redirected to https:// on the same host, path and query."
  }
  assert {
    condition     = output.minimum_tls_version == "1.2" && tonumber(one(oci_load_balancer_listener.https.connection_configuration).idle_timeout_in_seconds) == 3600
    error_message = "TLS 1.2 or later; the gateway's WebSockets stay open."
  }
}

run "tls_1_3_only_when_asked" {
  command = plan
  variables {
    minimum_tls_version = "1.3"
  }
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = one(oci_load_balancer_listener.https.ssl_configuration).protocols == tolist(["TLSv1.3"]) && one(oci_load_balancer_listener.https.ssl_configuration).cipher_suite_name == "oci-tls-13-ssl-cipher-suite-v3"
    error_message = "TLS 1.3 alone, with its suite."
  }
}

run "the_api_is_reached_through_its_private_load_balancer_uncached" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition = [for r in oci_load_balancer_load_balancer_routing_policy.this[0].rules : { name = r.name, condition = r.condition, backend_set = one(r.actions).backend_set_name, action = one(r.actions).name }] == [
      { name = "site_paths", condition = "any(http.request.url.path eq '/.well-known/security.txt')", backend_set = "site", action = "FORWARD_TO_BACKENDSET" },
      { name = "api_routes", condition = "any(http.request.url.path sw '/api/', http.request.url.path eq '/mcp', http.request.url.path sw '/.well-known/')", backend_set = "api", action = "FORWARD_TO_BACKENDSET" },
    ]
    error_message = "security.txt stays with the site; /api/*, /mcp and /.well-known/* go to the API; any other path is the site's."
  }
  assert {
    condition     = oci_load_balancer_listener.https.routing_policy_name == "routes" && oci_load_balancer_listener.https.default_backend_set_name == "site" && oci_load_balancer_load_balancer_routing_policy.this[0].condition_language_version == "V1"
    error_message = "The HTTPS listener routes by the policy and sends the rest to the site."
  }
  assert {
    condition     = oci_load_balancer_backend.api[0].ip_address == "10.20.32.10" && oci_load_balancer_backend.api[0].port == 443 && oci_load_balancer_backend.api[0].backendset_name == "api"
    error_message = "The API's private load balancer, by its address in the network, on the origin's port."
  }
  assert {
    condition     = one(oci_load_balancer_backend_set.api[0].ssl_configuration).protocols == tolist(["TLSv1.2", "TLSv1.3"]) && one(oci_load_balancer_backend_set.api[0].health_checker).protocol == "TCP" && one(oci_load_balancer_backend_set.api[0].health_checker).port == 443
    error_message = "TLS inside the network, to the listener the load balancer checks."
  }
  assert {
    condition     = data.oci_load_balancer_load_balancers.api[0].compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && one(data.oci_load_balancer_load_balancers.api[0].filter).values == tolist(["ocid1.loadbalancer.oc1.iad.api"])
    error_message = "api-service's load balancer, by its OCID."
  }
  assert {
    condition     = length(output.routes) == 3 && alltrue([for r in output.routes : !r.cache])
    error_message = "Every routed path bypasses the cache: nothing on this edge caches."
  }
}

run "an_api_origin_on_another_port_keeps_it" {
  command = plan
  variables {
    api_origin_url = "https://api-origin.staging.example.com:8443"
  }
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = oci_load_balancer_backend.api[0].port == 8443 && one(oci_load_balancer_backend_set.api[0].health_checker).port == 8443 && one(one(oci_core_network_security_group_security_rule.this["api-in"].tcp_options).destination_port_range).min == 8443
    error_message = "The backend, its check and the groups' rule use the origin's port."
  }
}

run "only_the_cdn_reaches_the_api_s_load_balancer" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition = (
      oci_core_network_security_group_security_rule.this["api-in"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.apilb" &&
      oci_core_network_security_group_security_rule.this["api-in"].direction == "INGRESS" &&
      oci_core_network_security_group_security_rule.this["api-in"].source_type == "NETWORK_SECURITY_GROUP" &&
      oci_core_network_security_group_security_rule.this["api-in"].source == "ocid1.networksecuritygroup.oc1.iad.cdn" &&
      one(one(oci_core_network_security_group_security_rule.this["api-in"].tcp_options).destination_port_range).max == 443
    )
    error_message = "The API's load balancer admits this load balancer's group on its listener, and only it."
  }
  assert {
    condition     = oci_core_network_security_group_security_rule.this["api-out"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.cdn" && oci_core_network_security_group_security_rule.this["api-out"].destination == "ocid1.networksecuritygroup.oc1.iad.apilb" && oci_core_network_security_group_security_rule.this["api-out"].direction == "EGRESS"
    error_message = "This load balancer reaches the API's group and nothing else."
  }
  assert {
    condition     = toset([for k, r in oci_core_network_security_group_security_rule.this : k if r.direction == "INGRESS" && r.source == "0.0.0.0/0"]) == toset(["https-in", "http-in", "mtu-in"]) && oci_core_network_security_group_security_rule.this["mtu-in"].protocol == "1" && one(oci_core_network_security_group_security_rule.this["mtu-in"].icmp_options).code == 4
    error_message = "The internet reaches 443, 80 (redirected) and path MTU discovery only."
  }
  assert {
    condition     = toset([for k, r in oci_core_network_security_group_security_rule.this : one(one(r.tcp_options).destination_port_range).min if r.protocol == "6" && r.source == "0.0.0.0/0"]) == toset([443, 80]) && alltrue([for r in oci_core_network_security_group_security_rule.this : !r.stateless])
    error_message = "Only HTTPS and HTTP, statefully."
  }
  assert {
    condition     = oci_core_network_security_group.this.vcn_id == "ocid1.vcn.oc1.iad.vcn" && oci_core_network_security_group.this.display_name == "nexgile-staging-web-static"
    error_message = "The load balancer's group, in the environment's network."
  }
}

run "ops_13_edge_in_the_firewall" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = oci_waf_web_app_firewall.this[0].backend_type == "LOAD_BALANCER" && oci_waf_web_app_firewall.this[0].load_balancer_id == "ocid1.loadbalancer.oc1.iad.cdn" && oci_waf_web_app_firewall.this[0].web_app_firewall_policy_id == "ocid1.webappfirewallpolicy.oc1.iad.cdn"
    error_message = "The firewall policy is on the CDN's load balancer, the only place that sees the client's address."
  }
  assert {
    condition     = { for a in oci_waf_web_app_firewall_policy.this[0].actions : a.name => a.type == "RETURN_HTTP_RESPONSE" ? "${a.type} ${a.code}" : a.type } == { "allow" = "ALLOW", "body-too-large" = "RETURN_HTTP_RESPONSE 413", "too-many-requests" = "RETURN_HTTP_RESPONSE 429" }
    error_message = "413 and 429 answers, as api-service's edge says."
  }
  assert {
    condition = (
      one(oci_waf_web_app_firewall_policy.this[0].request_access_control).default_action_name == "allow" &&
      one(one(oci_waf_web_app_firewall_policy.this[0].request_access_control).rules).action_name == "body-too-large" &&
      one(one(oci_waf_web_app_firewall_policy.this[0].request_access_control).rules).condition_language == "JMESPATH" &&
      one(one(oci_waf_web_app_firewall_policy.this[0].request_access_control).rules).condition == "to_number(http.request.headers.\"content-length\"[0]) > `52428800`"
    )
    error_message = "A Content-Length above 50 MB is refused on every path, as on AWS."
  }
  assert {
    condition = (
      one(one(oci_waf_web_app_firewall_policy.this[0].request_rate_limiting).rules).type == "REQUEST_RATE_LIMITING" &&
      one(one(oci_waf_web_app_firewall_policy.this[0].request_rate_limiting).rules).action_name == "too-many-requests" &&
      one(one(oci_waf_web_app_firewall_policy.this[0].request_rate_limiting).rules).condition == "(starts_with(http.request.url.path, '/api/') || http.request.url.path == '/mcp' || starts_with(http.request.url.path, '/.well-known/')) && !address_in(connection.source.address, ['198.51.100.0/24', '2001:db8::/32'])"
    )
    error_message = "The per-IP limit counts the API's paths, and staging's exempt ranges skip it."
  }
  assert {
    condition     = one(one(one(oci_waf_web_app_firewall_policy.this[0].request_rate_limiting).rules).configurations).requests_limit == 1200 && one(one(one(oci_waf_web_app_firewall_policy.this[0].request_rate_limiting).rules).configurations).period_in_seconds == 60
    error_message = "1,200 requests a minute per client address."
  }
  assert {
    condition     = length(oci_waf_web_app_firewall_policy.this[0].request_protection) == 0 && length(oci_waf_web_app_firewall_policy.this[0].response_access_control) == 0
    error_message = "No body inspection (it reads at most 8 KB and uploads go through /api/*), no response rule."
  }
}

run "production_exempts_nobody" {
  command = plan
  variables {
    env       = "production"
    host_name = "app.example.com"
    oci       = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaaproduction", region = "us-ashburn-1" }
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 600, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 10485760, status = 413 }
    }
  }
  expect_failures = [terraform_data.site_origin]

  override_data {
    target = data.oci_core_vcns.env
    values = {
      virtual_networks = [{
        id                 = "ocid1.vcn.oc1.iad.prod", display_name = "nexgile-production", compartment_id = "ocid1.compartment.oc1..aaaaaaaaproduction", cidr_block = "10.30.0.0/16", state = "AVAILABLE",
        byoipv6cidr_blocks = [], byoipv6cidr_details = [], cidr_blocks = ["10.30.0.0/16"], default_dhcp_options_id = "", default_route_table_id = "", default_security_list_id = "", defined_tags = {}, dns_label = "",
        freeform_tags      = {}, ipv6cidr_blocks = [], ipv6private_cidr_blocks = [], is_ipv6enabled = false, is_oracle_gua_allocation_enabled = false, security_attributes = {}, time_created = "", vcn_domain_name = "",
      }]
    }
  }

  assert {
    condition     = one(one(oci_waf_web_app_firewall_policy.this[0].request_rate_limiting).rules).condition == "(starts_with(http.request.url.path, '/api/') || http.request.url.path == '/mcp' || starts_with(http.request.url.path, '/.well-known/'))"
    error_message = "No address skips production's limit."
  }
  assert {
    condition     = one(one(one(oci_waf_web_app_firewall_policy.this[0].request_rate_limiting).rules).configurations).requests_limit == 600 && one(one(oci_waf_web_app_firewall_policy.this[0].request_access_control).rules).condition == "to_number(http.request.headers.\"content-length\"[0]) > `10485760`"
    error_message = "The limits are api-service's edge's."
  }
  assert {
    condition     = oci_load_balancer_load_balancer.this.is_delete_protection_enabled && data.oci_core_subnets.public.vcn_id == "ocid1.vcn.oc1.iad.prod"
    error_message = "Production's load balancer cannot be deleted; it is in production's network."
  }
}

run "the_frames_origin_serves_without_cookies_and_without_the_api" {
  command = plan
  variables {
    bucket            = "web-frames"
    bucket_name       = "nexgile-staging-web-frames"
    host_name         = "frames.staging.example-frames.com"
    certificate_id    = "ocid1.certificate.oc1.iad.frames"
    headers_file      = "apps/web/dist-frames/_headers.json"
    frames_only       = true
    api_origin_url    = null
    api_load_balancer = null
    api_edge          = null
  }
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = oci_load_balancer_listener.https.rule_set_names == tolist(["removed_headers"]) && [for i in oci_load_balancer_rule_set.removed_headers[0].items : "${i.action} ${i.header}"] == ["REMOVE_HTTP_RESPONSE_HEADER Set-Cookie"]
    error_message = "Set-Cookie is removed from every answer of the frames host (WEB-13)."
  }
  assert {
    condition     = length(oci_load_balancer_load_balancer_routing_policy.this) + length(oci_load_balancer_backend_set.api) + length(oci_load_balancer_backend.api) + length(data.oci_load_balancer_load_balancers.api) + length(oci_waf_web_app_firewall_policy.this) + length(oci_waf_web_app_firewall.this) == 0 && oci_load_balancer_listener.https.routing_policy_name == null
    error_message = "No route, no API backend and no edge limits: the frames host serves frame.html and its kit only."
  }
  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if startswith(k, "api-")]) == 0 && tonumber(one(oci_load_balancer_listener.https.connection_configuration).idle_timeout_in_seconds) == 60
    error_message = "No way to the API, and no long idle timeout."
  }
  assert {
    condition     = output.default_document == "frame.html" && output.fallback_document == null && tolist(output.removed_response_headers) == tolist(["Set-Cookie"]) && oci_load_balancer_load_balancer.this.display_name == "nexgile-staging-web-frames"
    error_message = "The frames origin's own documents and load balancer."
  }
}

run "web_static_keeps_its_cookies" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = length(oci_load_balancer_rule_set.removed_headers) == 0 && length(oci_load_balancer_listener.https.rule_set_names) == 0
    error_message = "The app host removes no header: platform-api's sign-in cookies pass."
  }
}

run "the_load_balancer_logs_every_request_and_error" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = toset(keys(oci_logging_log.this)) == toset(["access", "error"]) && alltrue([for k, l in oci_logging_log.this : one(one(l.configuration).source).resource == "ocid1.loadbalancer.oc1.iad.cdn" && one(one(l.configuration).source).service == "loadbalancer" && one(one(l.configuration).source).category == k && l.retention_duration == 90 && l.is_enabled && l.log_group_id == "ocid1.loggroup.oc1.iad.cdn"])
    error_message = "Access logs (with the firewall rule that refused a request) and error logs, kept 90 days."
  }
  assert {
    condition     = oci_logging_log_group.this.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && oci_logging_log_group.this.display_name == "nexgile-staging-web-static"
    error_message = "In a log group of the environment's compartment."
  }
}

run "a_certificate_that_is_not_an_oci_certificate_is_refused" {
  command = plan
  variables {
    certificate_id = "arn:aws:acm:us-east-1:111111111111:certificate/33333333-3333-3333-3333-333333333333"
  }
  expect_failures = [terraform_data.site_origin, oci_load_balancer_load_balancer.this]
}

run "path_routes_are_refused" {
  command = plan
  variables {
    path_routes = [{ path_pattern = "/hooks/*", origin_url = "https://hooks.staging.example.com" }]
  }
  expect_failures = [terraform_data.site_origin, oci_load_balancer_load_balancer.this]
}

run "an_api_origin_without_its_load_balancer_is_refused" {
  command = plan
  variables {
    api_load_balancer = null
  }
  expect_failures = [terraform_data.site_origin, oci_load_balancer_load_balancer.this]
}

run "an_api_origin_without_the_edge_is_refused" {
  command = plan
  variables {
    api_edge = null
  }
  expect_failures = [terraform_data.site_origin, oci_load_balancer_load_balancer.this]
}

run "an_api_load_balancer_that_is_not_an_oci_load_balancer_is_refused" {
  command = plan
  variables {
    api_load_balancer = { id = "arn:aws:elasticloadbalancing:us-east-2:111111111111:loadbalancer/app/nexgile-staging-platform-api/0123456789abcdef" }
  }
  expect_failures = [terraform_data.site_origin, data.oci_load_balancer_load_balancers.api]
}

run "an_api_load_balancer_that_is_not_found_is_refused" {
  command = plan
  override_data {
    target = data.oci_load_balancer_load_balancers.api[0]
    values = { load_balancers = [] }
  }
  expect_failures = [terraform_data.site_origin, oci_load_balancer_backend.api]
}

run "a_public_api_load_balancer_is_refused" {
  command = plan
  override_data {
    target = data.oci_load_balancer_load_balancers.api[0]
    values = {
      load_balancers = [{
        id                 = "ocid1.loadbalancer.oc1.iad.api", display_name = "nexgile-staging-platform-api", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", is_private = false, state = "ACTIVE",
        ip_address_details = [{ ip_address = "198.51.100.20", is_public = true, reserved_ip = [] }], network_security_group_ids = ["ocid1.networksecuritygroup.oc1.iad.apilb"],
        defined_tags       = {}, freeform_tags = {}, ip_addresses = [], ip_mode = "IPV4", ipv6subnet_cidr = "", is_delete_protection_enabled = false, is_request_id_enabled = false, request_id_header = "",
        reserved_ips       = [], security_attributes = {}, shape = "flexible", shape_details = [], subnet_ids = [], system_tags = {}, time_created = "",
      }]
    }
  }
  expect_failures = [terraform_data.site_origin, oci_load_balancer_backend.api]
}

run "a_network_without_a_public_subnet_is_refused" {
  command = plan
  override_data {
    target = data.oci_core_subnets.public
    values = { subnets = [] }
  }
  expect_failures = [terraform_data.site_origin, oci_load_balancer_load_balancer.this]
}

run "a_firewall_condition_longer_than_oci_takes_is_refused" {
  command = plan
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = [for i in range(60) : "198.51.${i}.0/24"] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }
  expect_failures = [terraform_data.site_origin, oci_waf_web_app_firewall_policy.this]
}

# A plan, not an apply: the site's refusal stops every apply. The mocked
# reserved address is known at plan.
run "outputs" {
  command         = plan
  expect_failures = [terraform_data.site_origin]

  assert {
    condition     = output.cdn_host_name == "203.0.113.10" && output.dns_records == [{ type = "A", values = ["203.0.113.10"] }]
    error_message = "host_name is an A record to the load balancer's reserved address."
  }
  assert {
    condition     = output.tags["nexgile:service"] == "web-static" && output.tags["nexgile:env"] == "staging"
    error_message = "The module's tags."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
