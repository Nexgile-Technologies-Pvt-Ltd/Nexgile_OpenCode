# Tests of the Google Cloud cdn-static-site folder (OPS-02 M2) on a mocked
# provider: no project. The web, frames and not-a-table _headers.json fixtures
# are the AWS folder's (the web build's own builders); the others hold what
# Google's load balancer cannot carry.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      project = "nexgile-staging"
    }
  }
  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
}

variables {
  env            = "staging"
  bucket         = "web-static"
  bucket_name    = "nexgile-staging-web-static"
  origin         = { host = "nexgile-staging-web-static.storage.example.invalid" }
  host_name      = "app.staging.example.com"
  certificate_id = "projects/nexgile-staging/locations/global/certificates/nexgile-staging-cdn"
  headers_file   = "tests/fixtures/web/_headers.json"
  api_origin_url = "https://api-origin.staging.example.com"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_bucket_stays_private_and_the_load_balancer_reads_it" {
  command = plan

  assert {
    condition     = google_storage_bucket_iam_member.load_balancer.bucket == "nexgile-staging-web-static" && google_storage_bucket_iam_member.load_balancer.role == "roles/storage.objectViewer"
    error_message = "The load balancer may read the bucket's objects, and nothing more."
  }
  assert {
    condition     = google_storage_bucket_iam_member.load_balancer.member == "serviceAccount:service-123456789012@https-lb.iam.gserviceaccount.com"
    error_message = "The reader is the project's load balancer service agent, not allUsers."
  }
  assert {
    condition     = alltrue([for b in google_compute_backend_bucket.files : b.bucket_name == "nexgile-staging-web-static" && b.enable_cdn && b.compression_mode == "AUTOMATIC"])
    error_message = "Every class serves the bucket through Cloud CDN, compressed."
  }
}

run "files_are_kept_as_their_cache_rules_say" {
  command = plan

  assert {
    condition     = toset(keys(google_compute_backend_bucket.files)) == toset([local.class_key["prefix:/assets/"], local.class_key["prefix:/button/"], local.class_key["prefix:/"]])
    error_message = "web-static has three classes: hashed assets, the feedback button's files, and everything else (the document among it)."
  }
  assert {
    condition     = local.class_key["exact:/index.html"] == local.class_key["prefix:/"] && local.class_key["exact:/.well-known/security.txt"] == local.class_key["prefix:/"]
    error_message = "The document and security.txt get what every other file gets."
  }
  assert {
    condition = (
      one(google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].cdn_policy).cache_mode == "FORCE_CACHE_ALL" &&
      one(google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].cdn_policy).default_ttl == 31536000 &&
      one(google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].cdn_policy).client_ttl == 31536000
    )
    error_message = "Hashed assets are kept a year, at the edge and in the browser."
  }
  assert {
    condition     = one(google_compute_backend_bucket.files[local.class_key["prefix:/"]].cdn_policy).cache_mode == "USE_ORIGIN_HEADERS"
    error_message = "The rest is kept only as the object allows, and a private object allows nothing."
  }
  assert {
    condition     = alltrue([for b in google_compute_backend_bucket.files : one(b.cdn_policy).negative_caching == false])
    error_message = "A 404 is never kept: the next deploy's file is served at once."
  }
}

run "each_class_carries_the_build_s_headers" {
  command = plan

  assert {
    condition = (
      contains(google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].custom_response_headers, "Cache-Control: public, max-age=31536000, immutable") &&
      !contains(google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].custom_response_headers, "Cache-Control: no-cache") &&
      contains(google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].custom_response_headers, "Strict-Transport-Security: max-age=31536000; includeSubDomains") &&
      length(google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].custom_response_headers) == 9
    )
    error_message = "/assets/ gets every /* header, with /assets/*'s Cache-Control in place of /*'s (the later pattern wins)."
  }
  assert {
    condition = (
      contains(google_compute_backend_bucket.files[local.class_key["prefix:/button/"]].custom_response_headers, "Access-Control-Allow-Origin: *") &&
      contains(google_compute_backend_bucket.files[local.class_key["prefix:/button/"]].custom_response_headers, "Cross-Origin-Resource-Policy: cross-origin") &&
      !contains(google_compute_backend_bucket.files[local.class_key["prefix:/button/"]].custom_response_headers, "Cross-Origin-Resource-Policy: same-origin")
    )
    error_message = "/button/ may be loaded by any page."
  }
  assert {
    condition = (
      contains(google_compute_backend_bucket.files[local.class_key["prefix:/"]].custom_response_headers, "Cache-Control: no-cache") &&
      contains(google_compute_backend_bucket.files[local.class_key["prefix:/"]].custom_response_headers, "X-Frame-Options: DENY") &&
      anytrue([for h in google_compute_backend_bucket.files[local.class_key["prefix:/"]].custom_response_headers : startswith(h, "Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'")]) &&
      length(google_compute_backend_bucket.files[local.class_key["prefix:/"]].custom_response_headers) == 9
    )
    error_message = "Everything else gets the /* headers as the build wrote them."
  }
}

run "the_url_map_follows_web_serve" {
  command = apply

  assert {
    condition     = toset([for r in one(google_compute_url_map.this.path_matcher).route_rules : r.priority]) == toset([10000, 20000, 20001, 20002, 30000, 30001, 40000, 40001, 50000, 60002])
    error_message = "security.txt, the three API routes, /, the document, /button/, /assets/, shell routes, then everything else."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      one(r.match_rules).full_path_match == "/" &&
      one(one(r.route_action).url_rewrite).path_prefix_rewrite == "/index.html" &&
      r.service == google_compute_backend_bucket.files[local.class_key["prefix:/"]].id
    ) if r.priority == 30000])
    error_message = "/ gets index.html."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      one(r.match_rules).regex_match == "^(/o(/[^/.][^/]*)+|(/[^/.][^/]*)*/([^/.]+|[^/.][^/]*\\.([^/.]*[^/.A-Za-z0-9][^/.]*)?))/?$" &&
      one(one(one(r.route_action).url_rewrite).regex_rewrite).path_pattern == "^(/o(/[^/.][^/]*)+|(/[^/.][^/]*)*/([^/.]+|[^/.][^/]*\\.([^/.]*[^/.A-Za-z0-9][^/.]*)?))/?$" &&
      one(one(one(r.route_action).url_rewrite).regex_rewrite).path_substitution == "/index.html" &&
      one(one(r.route_action).url_rewrite).path_prefix_rewrite == null
    ) if r.priority == 50000])
    error_message = "A shell route (a page of an organisation, or no extension in its last segment; no dot segment) gets index.html."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      one(r.match_rules).prefix_match == "/assets/" && length(r.route_action) == 0 &&
      r.service == google_compute_backend_bucket.files[local.class_key["prefix:/assets/"]].id
    ) if r.priority == 40001])
    error_message = "/assets/ is served as it is, before shell routes."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      one(r.match_rules).prefix_match == "/button/" && length(r.route_action) == 0 &&
      r.service == google_compute_backend_bucket.files[local.class_key["prefix:/button/"]].id
    ) if r.priority == 40000])
    error_message = "/button/ (the feedback button's files, BTN-2) is served as it is, before shell routes."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      one(r.match_rules).full_path_match == "/.well-known/security.txt" && length(r.route_action) == 0 &&
      r.service == google_compute_backend_bucket.files[local.class_key["exact:/.well-known/security.txt"]].id
    ) if r.priority == 10000])
    error_message = "security.txt comes from the bucket, before the /.well-known/ route."
  }
  assert {
    condition     = one(google_compute_url_map.this.path_matcher).default_service == google_compute_backend_bucket.files[local.class_key["prefix:/"]].id && toset(one(google_compute_url_map.this.host_rule).hosts) == toset(["app.staging.example.com"])
    error_message = "host_name's paths no rule names come from the bucket."
  }
  assert {
    condition     = one(google_compute_url_map.this.default_url_redirect).host_redirect == "app.staging.example.com" && one(google_compute_url_map.this.default_url_redirect).https_redirect
    error_message = "Any other host, the bare address included, is sent to https://host_name: the bucket's listing is never reachable."
  }
}

run "routes_go_to_their_origin_uncached" {
  command = apply

  assert {
    condition     = keys(google_compute_global_network_endpoint_group.route) == ["route-0"] && google_compute_global_network_endpoint_group.route["route-0"].network_endpoint_type == "INTERNET_FQDN_PORT"
    error_message = "The API's origin is reached by its name over the internet."
  }
  assert {
    condition     = google_compute_global_network_endpoint.route["route-0"].fqdn == "api-origin.staging.example.com" && google_compute_global_network_endpoint.route["route-0"].port == 443
    error_message = "The endpoint is api_origin_url's host on 443."
  }
  assert {
    condition = (
      google_compute_backend_service.route["route-0"].protocol == "HTTPS" && google_compute_backend_service.route["route-0"].load_balancing_scheme == "EXTERNAL_MANAGED" &&
      google_compute_backend_service.route["route-0"].enable_cdn == false && google_compute_backend_service.route["route-0"].timeout_sec == 3600 &&
      google_compute_backend_service.route["route-0"].security_policy == null
    )
    error_message = "Over HTTPS, never cached, open an hour for /api/'s WebSockets, and with no Cloud Armor policy when the API's load balancer enforces OPS-13."
  }
  assert {
    condition = toset([for r in one(google_compute_url_map.this.path_matcher).route_rules : "${coalesce(one(r.match_rules).prefix_match, one(r.match_rules).full_path_match)} ${one(one(r.route_action).url_rewrite).host_rewrite}" if(
      r.priority >= 20000 && r.priority < 30000 && r.service == google_compute_backend_service.route["route-0"].id && one(one(r.route_action).url_rewrite).path_prefix_rewrite == null
    )]) == toset(["/api/ api-origin.staging.example.com", "/mcp api-origin.staging.example.com", "/.well-known/ api-origin.staging.example.com"])
    error_message = "/api/*, /mcp and /.well-known/* go to the API with its own host name and their paths unchanged."
  }
}

run "a_path_route_keeps_its_origin_s_port_and_path" {
  command = apply
  variables {
    path_routes = [{ path_pattern = "/hooks/*", origin_url = "https://hooks.staging.example.com:8443/in" }]
  }

  assert {
    condition     = google_compute_global_network_endpoint.route["route-1"].fqdn == "hooks.staging.example.com" && google_compute_global_network_endpoint.route["route-1"].port == 8443 && google_compute_backend_service.route["route-1"].timeout_sec == 60
    error_message = "The route's origin is its host on its port; with no WebSocket, a minute's timeout."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      one(r.match_rules).prefix_match == "/hooks/" && r.service == google_compute_backend_service.route["route-1"].id &&
      one(one(r.route_action).url_rewrite).path_prefix_rewrite == "/in/hooks/" && one(one(r.route_action).url_rewrite).host_rewrite == "hooks.staging.example.com"
    ) if r.priority == 20003])
    error_message = "/hooks/x reaches https://hooks.staging.example.com:8443/in/hooks/x."
  }
}

run "the_api_s_own_backend_service_is_used_directly" {
  command = plan
  variables {
    api_load_balancer = { id = "projects/nexgile-staging/global/backendServices/nexgile-staging-api" }
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24"] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition     = length(google_compute_backend_service.route) == 0 && length(google_compute_global_network_endpoint_group.route) == 0 && length(google_compute_security_policy.api) == 0
    error_message = "No origin over the internet, and no Cloud Armor policy here: api-service attaches OPS-13's to its own backend service."
  }
  assert {
    condition = length([for r in one(google_compute_url_map.this.path_matcher).route_rules : r if(
      r.priority >= 20000 && r.priority < 30000 && r.service == "projects/nexgile-staging/global/backendServices/nexgile-staging-api" && length(r.route_action) == 0
    )]) == 3
    error_message = "The three API routes go to api-service's backend service, unchanged."
  }
}

run "an_api_load_balancer_that_is_not_a_global_backend_service_is_refused" {
  command = plan
  variables {
    api_load_balancer = { id = "projects/nexgile-staging/regions/us-east1/backendServices/nexgile-staging-api" }
  }
  expect_failures = [google_compute_url_map.this]
}

run "ops_13_edge_on_cloud_armor" {
  command = apply
  variables {
    api_edge = {
      rate_limit = {
        key          = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429
        exempt_cidrs = ["198.51.100.0/24", "203.0.113.0/24", "192.0.2.0/24", "198.18.0.0/24", "198.18.1.0/24", "198.18.2.0/24", "198.18.3.0/24", "198.18.4.0/24", "198.18.5.0/24", "198.18.6.0/24", "2001:db8::/48", "2001:db8:1::/48"]
      }
      max_body = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition     = google_compute_security_policy.api[0].type == "CLOUD_ARMOR" && google_compute_backend_service.route["route-0"].security_policy == google_compute_security_policy.api[0].id
    error_message = "This load balancer, the only one that sees the client's address, carries the API's per-IP limit."
  }
  assert {
    condition     = toset([for r in google_compute_security_policy.api[0].rule : r.priority]) == toset([900, 901, 1000, 2147483647])
    error_message = "Twelve exempt ranges take two allow rules (ten ranges each at most), then the limit, then the default."
  }
  assert {
    condition = (
      toset(flatten([for r in google_compute_security_policy.api[0].rule : one(one(r.match).config).src_ip_ranges if r.priority < 1000])) == toset(var.api_edge.rate_limit.exempt_cidrs) &&
      alltrue([for r in google_compute_security_policy.api[0].rule : r.action == "allow" && length(one(one(r.match).config).src_ip_ranges) <= 10 if r.priority < 1000])
    )
    error_message = "Staging's load-test and penetration-test ranges skip the limit."
  }
  assert {
    condition = alltrue([for r in google_compute_security_policy.api[0].rule : (
      r.action == "throttle" &&
      one(one(r.match).expr).expression == "request.path.startsWith('/api/') || request.path == '/mcp' || request.path.startsWith('/.well-known/')" &&
      one(r.rate_limit_options).exceed_action == "deny(429)" && one(r.rate_limit_options).conform_action == "allow" && one(r.rate_limit_options).enforce_on_key == "IP" &&
      one(one(r.rate_limit_options).rate_limit_threshold).count == 1200 && one(one(r.rate_limit_options).rate_limit_threshold).interval_sec == 60
    ) if r.priority == 1000])
    error_message = "1,200 requests a minute per client address on the API's paths, then 429."
  }
}

run "production_exempts_nobody" {
  command = apply
  variables {
    env = "production"
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 600, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition     = toset([for r in google_compute_security_policy.api[0].rule : r.priority]) == toset([1000, 2147483647])
    error_message = "With no exempt ranges, only the limit and the default."
  }
}

run "a_status_cloud_armor_cannot_send_is_refused" {
  command = plan
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 418, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }
  expect_failures = [google_compute_security_policy.api]
}

run "the_buckets_edge_policy_refuses_what_web_serve_never_serves" {
  command = apply

  assert {
    condition     = google_compute_security_policy.files.type == "CLOUD_ARMOR_EDGE" && alltrue([for b in google_compute_backend_bucket.files : b.edge_security_policy == google_compute_security_policy.files.id])
    error_message = "Every class is behind the edge policy."
  }
  assert {
    condition = alltrue([for r in google_compute_security_policy.files.rule : (
      r.action == "deny(404)" && strcontains(one(one(r.match).expr).expression, "_headers\\\\.json") && strcontains(one(one(r.match).expr).expression, "bundle-report\\\\.json") &&
      strcontains(one(one(r.match).expr).expression, "(request.path.endsWith('.map') && !request.path.startsWith('/o/'))") && strcontains(one(one(r.match).expr).expression, "request.path.contains('\\\\')")
    ) if r.priority == 1000])
    error_message = "Build files, source maps and backslashes are a 404."
  }
  assert {
    condition = alltrue([for r in google_compute_security_policy.files.rule : (
      r.action == "deny(404)" && one(one(r.match).expr).expression == "request.path.contains('/.') && request.path != '/.well-known/security.txt'"
    ) if r.priority == 1100])
    error_message = "Dot paths are a 404, except security.txt."
  }
  assert {
    condition     = length(google_compute_security_policy.files.rule) == 3
    error_message = "Two deny rules and the default."
  }
}

run "the_frames_origin_serves_its_files_only" {
  command = apply
  variables {
    bucket         = "web-frames"
    bucket_name    = "nexgile-staging-web-frames"
    origin         = { host = "nexgile-staging-web-frames.storage.example.invalid" }
    host_name      = "frames.staging.example-frames.com"
    headers_file   = "tests/fixtures/frames/_headers.json"
    api_origin_url = null
    frames_only    = true
  }

  assert {
    condition     = length(google_compute_backend_bucket.files) == 5 && length(google_compute_backend_service.route) == 0
    error_message = "frame.html, the kit's JavaScript, the kit, /assets/ and the rest each have a class; no routes."
  }
  assert {
    condition = (
      contains(google_compute_backend_bucket.files[local.class_key["exact:/frame.html"]].custom_response_headers, "Content-Type: text/html; charset=utf-8") &&
      contains(google_compute_backend_bucket.files[local.class_key["exact:/frame.html"]].custom_response_headers, "Cross-Origin-Resource-Policy: cross-origin") &&
      one(google_compute_backend_bucket.files[local.class_key["exact:/frame.html"]].cdn_policy).cache_mode == "USE_ORIGIN_HEADERS"
    )
    error_message = "frame.html gets its own headers and is not kept."
  }
  assert {
    condition = (
      contains(google_compute_backend_bucket.files[local.class_key["exact:/kit/artifact-kit.js"]].custom_response_headers, "Content-Type: text/javascript; charset=utf-8") &&
      contains(google_compute_backend_bucket.files[local.class_key["exact:/kit/artifact-kit.js"]].custom_response_headers, "Access-Control-Allow-Origin: *") &&
      one(google_compute_backend_bucket.files[local.class_key["exact:/kit/artifact-kit.js"]].cdn_policy).default_ttl == 3600 &&
      !anytrue([for h in google_compute_backend_bucket.files[local.class_key["prefix:/kit/"]].custom_response_headers : startswith(h, "Content-Type:")]) &&
      one(google_compute_backend_bucket.files[local.class_key["prefix:/kit/"]].cdn_policy).default_ttl == 3600
    )
    error_message = "The kit is kept an hour; its JavaScript gets its own Content-Type as well."
  }
  assert {
    condition     = toset([for r in one(google_compute_url_map.this.path_matcher).route_rules : r.priority]) == toset([30000, 30001, 30002, 40000, 60001, 60002])
    error_message = "No shell routes and no API routes on the frames origin."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      one(one(r.route_action).url_rewrite).path_prefix_rewrite == "/frame.html" && r.service == google_compute_backend_bucket.files[local.class_key["exact:/frame.html"]].id
    ) if r.priority == 30000])
    error_message = "/ gets frame.html, with frame.html's headers."
  }
  assert {
    condition = alltrue([for r in one(google_compute_url_map.this.path_matcher).route_rules : (
      r.service == google_compute_backend_bucket.files[local.class_key["exact:/kit/artifact-kit.js"]].id
    ) if r.priority == 30002])
    error_message = "/kit/artifact-kit.js is served by its own class."
  }
}

run "braces_in_a_header_are_written_twice" {
  command = plan
  variables {
    headers_file = "tests/fixtures/braces/_headers.json"
  }

  assert {
    condition     = contains(google_compute_backend_bucket.files[local.class_key["prefix:/"]].custom_response_headers, "X-Example: a{{b}}c")
    error_message = "The load balancer reads {name} as a variable, so a brace is written twice."
  }
}

run "https_on_both_address_families_and_http_redirected" {
  command = apply

  assert {
    condition     = toset(keys(google_compute_global_forwarding_rule.this)) == toset(["ipv4-443", "ipv4-80", "ipv6-443", "ipv6-80"]) && alltrue([for f in google_compute_global_forwarding_rule.this : f.load_balancing_scheme == "EXTERNAL_MANAGED"])
    error_message = "HTTPS and HTTP on an IPv4 and an IPv6 address."
  }
  assert {
    condition = (
      google_compute_global_forwarding_rule.this["ipv4-443"].target == google_compute_target_https_proxy.this.id && google_compute_global_forwarding_rule.this["ipv6-443"].target == google_compute_target_https_proxy.this.id &&
      google_compute_global_forwarding_rule.this["ipv4-80"].target == google_compute_target_http_proxy.redirect.id && google_compute_global_forwarding_rule.this["ipv6-80"].target == google_compute_target_http_proxy.redirect.id &&
      google_compute_global_forwarding_rule.this["ipv6-443"].ip_address == google_compute_global_address.this["IPV6"].id
    )
    error_message = "443 is the site; 80 only redirects."
  }
  assert {
    condition     = one(google_compute_url_map.redirect.default_url_redirect).https_redirect && one(google_compute_url_map.redirect.default_url_redirect).strip_query == false && google_compute_target_http_proxy.redirect.url_map == google_compute_url_map.redirect.id
    error_message = "http:// is redirected to https://, query kept."
  }
  assert {
    condition     = one(google_compute_target_https_proxy.this.certificate_manager_certificates) == "projects/nexgile-staging/locations/global/certificates/nexgile-staging-cdn" && google_compute_target_https_proxy.this.ssl_policy == google_compute_ssl_policy.this.id
    error_message = "HTTPS with dns-tls's certificate and the TLS policy."
  }
  assert {
    condition     = google_compute_ssl_policy.this.min_tls_version == "TLS_1_2" && google_compute_ssl_policy.this.profile == "MODERN"
    error_message = "TLS 1.2 or later by default."
  }
  assert {
    condition     = google_compute_global_address.this["IPV4"].labels["nexgile_env"] == "staging" && google_compute_global_address.this["IPV4"].labels["nexgile_cost-center"] == "cloud" && google_compute_global_address.this["IPV4"].labels["nexgile_service"] == "web-static"
    error_message = "The addresses carry the tags as labels."
  }
}

run "tls_1_3_uses_the_restricted_profile" {
  command = plan
  variables {
    minimum_tls_version = "1.3"
  }

  assert {
    condition     = google_compute_ssl_policy.this.min_tls_version == "TLS_1_3" && google_compute_ssl_policy.this.profile == "RESTRICTED"
    error_message = "minimum_tls_version 1.3 takes Google's RESTRICTED profile."
  }
}

run "a_certificate_that_is_not_certificate_manager_s_is_refused" {
  command = plan
  variables {
    certificate_id = "projects/nexgile-staging/global/sslCertificates/nexgile-staging-cdn"
  }
  expect_failures = [google_compute_target_https_proxy.this]
}

run "a_bucket_name_that_is_not_a_cloud_storage_name_is_refused" {
  command = plan
  variables {
    bucket_name = "arn:aws:s3:::nexgile-staging-web-static"
  }
  expect_failures = [google_compute_backend_bucket.files]
}

run "a_headers_file_that_is_not_a_table_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/not-a-table/_headers.json"
  }
  expect_failures = [google_compute_url_map.this]
}

run "a_header_pattern_google_cannot_match_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/glob/_headers.json"
  }
  expect_failures = [google_compute_url_map.this]
}

run "a_route_pattern_google_cannot_match_is_refused" {
  command = plan
  variables {
    path_routes = [{ path_pattern = "/hooks/*/in", origin_url = "https://hooks.staging.example.com" }]
  }
  expect_failures = [google_compute_url_map.this]
}

run "more_headers_than_google_adds_are_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/many/_headers.json"
  }
  expect_failures = [google_compute_url_map.this]
}

run "more_than_8_kb_of_headers_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/large/_headers.json"
  }
  expect_failures = [google_compute_url_map.this]
}

run "outputs_after_apply" {
  command = apply

  override_resource {
    target = google_compute_global_address.this["IPV4"]
    values = {
      address = "203.0.113.10"
    }
  }
  override_resource {
    target = google_compute_global_address.this["IPV6"]
    values = {
      address = "2001:db8::10"
    }
  }

  assert {
    condition     = output.cdn_host_name == "203.0.113.10"
    error_message = "cdn_host_name is the load balancer's IPv4 address."
  }
  assert {
    condition     = output.dns_records == [{ type = "A", values = ["203.0.113.10"] }, { type = "AAAA", values = ["2001:db8::10"] }]
    error_message = "host_name points at both addresses, with no CNAME: Google's load balancer has no host name."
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
