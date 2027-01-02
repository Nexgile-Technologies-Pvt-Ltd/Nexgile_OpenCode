# Google Cloud implementation of the cdn-static-site module (OPS-02 M2): a
# global external Application Load Balancer with Cloud CDN in front of the
# web-static or web-frames bucket. Google's load balancer runs no code per
# request, so what CloudFront's two functions do on AWS is written into the URL
# map's route rules here:
# - which file a path gets (web:serve's rules): / is the default document; on
#   web-static a path under /o/ (its last part may be a name like
#   Basket.Service), or one with no file extension outside /assets/ and
#   /button/, with no dot segment is a shell route and gets index.html. Build files, source maps,
#   dot paths (except /.well-known/security.txt) and paths with a backslash
#   are refused with a 404 by the buckets' edge security policy, even if a
#   deploy left one in the bucket;
# - which headers it gets: the build's _headers.json, as security-headers.ts
#   reads it, resolved per class of paths. Each class has a backend bucket of
#   its own carrying its headers (Google documents custom response headers on
#   backend buckets), so a pattern must be an exact path or a path prefix
#   ending in one *, as the web build writes them.
# Routed paths go to their origins uncached. The bucket stays private: the load
# balancer's service agent reads it. Cloud Storage sets no cookie, and the
# frames host has no other origin, so no header is left to remove there.

data "google_client_config" "current" {}

data "google_project" "this" {
  project_id = data.google_client_config.current.project
}

locals {
  name   = "nexgile-${var.env}-${var.bucket}"
  labels = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }

  headers_json = file(var.headers_file)
  # The build writes a map of path patterns to maps of header names to values.
  headers_valid = can(jsondecode(local.headers_json)) && try(alltrue([
    for pattern, headers in jsondecode(local.headers_json) : startswith(pattern, "/") && alltrue([for name, value in headers : can(regex("^[A-Za-z0-9-]+$", name)) && can(tostring(value))])
  ]), false)
  table = { for p, h in try(jsondecode(local.headers_json), {}) : p => h if local.headers_valid }
  # The file's order matters (a later pattern's value replaces an earlier
  # one's), and a decoded object forgets it. In this format the only keys
  # followed by an object are the patterns, so they are found in order in the
  # text.
  patterns = [for m in regexall("\"((?:[^\"\\\\]|\\\\.)*)\"\\s*:\\s*\\{", local.headers_json) : m[0] if contains(keys(local.table), m[0])]
  # Exact paths, or one * at the end: Google's route rules match those.
  patterns_supported = alltrue([for p in local.patterns : !strcontains(trimsuffix(p, "*"), "*")])

  # Path classes, each one route rule: exact paths (the table's, the cache
  # rules', the documents) and prefixes (the table's and the cache rules'
  # patterns ending in *, and / for everything else), longest first.
  exact_paths = distinct(concat(
    [for p in local.patterns : p if !endswith(p, "*")],
    [for r in local.cache_rules : r.path_pattern if !endswith(r.path_pattern, "*")],
    ["/${local.default_document}"],
    local.fallback_document == null ? [] : ["/${local.fallback_document}"],
  ))
  prefixes = [for k in reverse(sort(distinct(concat(
    ["00001/"],
    [for p in local.patterns : format("%05d%s", length(trimsuffix(p, "*")), trimsuffix(p, "*")) if endswith(p, "*")],
    [for r in local.cache_rules : format("%05d%s", length(trimsuffix(r.path_pattern, "*")), trimsuffix(r.path_pattern, "*")) if endswith(r.path_pattern, "*")],
  )))) : substr(k, 5, -1)]

  # The headers each class gets: every pattern that matches it, in the file's
  # order, a later value replacing an earlier one (names compared without
  # case, as the CloudFront Function does).
  exact_headers  = { for e in concat(local.exact_paths, local.route_exceptions) : e => [for k, h in merge([for p in local.patterns : { for n, v in local.table[p] : lower(n) => { name = n, value = tostring(v) } } if p == e || (endswith(p, "*") && startswith(e, trimsuffix(p, "*")))]...) : h] }
  prefix_headers = { for c in local.prefixes : c => [for k, h in merge([for p in local.patterns : { for n, v in local.table[p] : lower(n) => { name = n, value = tostring(v) } } if endswith(p, "*") && startswith(c, trimsuffix(p, "*"))]...) : h] }

  # How long the edge keeps each class, from its cache rule's max-age (an exact
  # rule before the longest prefix rule), none for no-cache. Anything no rule
  # names (the fallback document, shell routes) is never kept.
  rule_ttls = { for r in local.cache_rules : r.path_pattern => try(tonumber(regex("max-age=([0-9]+)", r.cache_control)[0]), 0) }
  exact_ttls = { for e in local.exact_paths : e => try(tonumber(split(" ", reverse(sort([
    for q, t in local.rule_ttls : format("%05d %d", q == e ? 99999 : length(q), t) if q == e || (endswith(q, "*") && startswith(e, trimsuffix(q, "*")))
  ]))[0])[1]), 0) }
  prefix_ttls = { for c in local.prefixes : c => try(tonumber(split(" ", reverse(sort([
    for q, t in local.rule_ttls : format("%05d %d", length(q), t) if endswith(q, "*") && startswith(c, trimsuffix(q, "*"))
  ]))[0])[1]), 0) }

  # One backend bucket per class of answer: its edge lifetime and its headers.
  # The load balancer's headers replace the object's own, and it reads {name}
  # as one of its variables, so a brace is written twice.
  class_of = { for k, c in local.class_ttl_headers : k => merge(c, {
    lines = [for h in c.headers : "${h.name}: ${replace(replace(h.value, "{", "{{"), "}", "}}")}"]
    size  = sum(concat([0], [for h in c.headers : length(h.name) + length(replace(replace(h.value, "{", "{{"), "}", "}}"))]))
  }) }
  class_ttl_headers = merge(
    { for e in concat(local.exact_paths, local.route_exceptions) : "exact:${e}" => {
      ttl = contains(local.exact_paths, e) ? local.exact_ttls[e] : 0, headers = local.exact_headers[e]
    } },
    { for c in local.prefixes : "prefix:${c}" => { ttl = local.prefix_ttls[c], headers = local.prefix_headers[c] } },
  )
  class_key = { for k, c in local.class_of : k => "${c.ttl}-${substr(sha1(jsonencode(c.headers)), 0, 8)}" }
  classes   = { for k, c in local.class_of : local.class_key[k] => c... }

  # One origin per distinct URL: https://host[:port][/path].
  route_origin_urls = distinct([for r in local.routes : r.origin_url])
  route_origins = { for i, url in local.route_origin_urls : url => {
    key  = "route-${i}"
    host = regex("^https://([^/:]+)", url)[0]
    port = try(tonumber(regex("^https://[^/:]+:([0-9]+)", url)[0]), 443)
    path = trimsuffix(try(regex("^https://[^/]+(/.*)$", url)[0], ""), "/")
    # The API's own backend service (api-service/gcp's load_balancer), on this
    # load balancer: the API has no address of its own on the internet.
    api = var.api_load_balancer != null && url == var.api_origin_url
    # A WebSocket lasts as long as the backend service's timeout allows.
    websocket = anytrue([for r in local.routes : r.websocket if r.origin_url == url])
  } }
  # Backend services this folder makes, for origins reached over the internet.
  internet_origins = { for url, o in local.route_origins : o.key => merge(o, { url = url }) if !o.api }
  routes_supported = alltrue([for r in local.routes : !strcontains(trimsuffix(r.path_pattern, "*"), "*")])

  # The paths a route leaves to the bucket (/.well-known/security.txt) come
  # first, then the routes.
  route_exceptions = distinct(flatten([for r in local.routes : r.except]))

  # OPS-13's per-IP limit on the backend service of an API reached over the
  # internet: this load balancer is the only one that sees the client's
  # address. Where the API is api-service's own backend service, api-service
  # attaches the same limit to it. Cloud Armor refuses only with 403, 404, 429
  # or 502, so the body limit (413) stays with platform-api's own limit.
  edge_here           = var.api_edge != null && var.api_load_balancer == null
  api_path_expression = join(" || ", [for r in local.api_routes : endswith(r.path_pattern, "*") ? "request.path.startsWith('${trimsuffix(r.path_pattern, "*")}')" : "request.path == '${r.path_pattern}'"])
  # Cloud Armor takes at most ten ranges per rule.
  exempt_chunks = var.api_edge == null ? [] : chunklist(var.api_edge.rate_limit.exempt_cidrs, 10)

  # The route rules, in the order the URL map tries them.
  bucket_rule = {
    for i, e in local.route_exceptions : format("1%04d", i) => { full = e, prefix = null, regex = null, service = local.class_key["exact:${e}"], rewrite = null }
  }
  routed = {
    for i, r in local.routes : format("2%04d", i) => {
      full    = endswith(r.path_pattern, "*") ? null : r.path_pattern
      prefix  = endswith(r.path_pattern, "*") ? trimsuffix(r.path_pattern, "*") : null
      origin  = local.route_origins[r.origin_url]
      rewrite = local.route_origins[r.origin_url].path == "" ? null : "${local.route_origins[r.origin_url].path}${trimsuffix(r.path_pattern, "*")}"
    }
  }
  files = merge(
    local.bucket_rule,
    # / gets the default document, with its headers (CloudFront applies them
    # to the path it rewrote); then every exact path.
    { "30000" = { full = "/", prefix = null, regex = null, service = local.class_key["exact:/${local.default_document}"], rewrite = "/${local.default_document}" } },
    { for i, e in local.exact_paths : format("3%04d", i + 1) => { full = e, prefix = null, regex = null, service = local.class_key["exact:${e}"], rewrite = null } },
    # Prefixes under /assets/ and /button/ before shell routes, which never are.
    { for i, c in local.prefixes : format("4%04d", i) => { full = null, prefix = c, regex = null, service = local.class_key["prefix:${c}"], rewrite = null } if startswith(c, "/assets/") || startswith(c, "/button/") },
    # A shell route (web:serve: a page of an organisation, or no extension in
    # its last segment; no dot segment) gets the fallback document and its headers.
    local.fallback_document == null ? {} : { "50000" = {
      full = null, prefix = null, regex = "^(/o(/[^/.][^/]*)+|(/[^/.][^/]*)*/([^/.]+|[^/.][^/]*\\.([^/.]*[^/.A-Za-z0-9][^/.]*)?))/?$", service = local.class_key["exact:/${local.fallback_document}"], rewrite = "/${local.fallback_document}"
    } },
    { for i, c in local.prefixes : format("6%04d", i) => { full = null, prefix = c, regex = null, service = local.class_key["prefix:${c}"], rewrite = null } if !startswith(c, "/assets/") && !startswith(c, "/button/") },
  )
}

# The load balancer reads the private bucket as its service agent, which Google
# creates with the project's first backend bucket. Viewing includes listing, so
# a missing file is a 404 rather than a 403; the bucket's listing itself (at /)
# is never reached: / is always rewritten, and other hosts are redirected.
resource "google_storage_bucket_iam_member" "load_balancer" {
  bucket     = var.bucket_name
  role       = "roles/storage.objectViewer"
  member     = "serviceAccount:service-${data.google_project.this.number}@https-lb.iam.gserviceaccount.com"
  depends_on = [google_compute_backend_bucket.files]
}

# Never read from the bucket, whatever a deploy left there (web:serve's
# siteFile): the build's own files, source maps, backslashes, and dot paths
# but RFC 9116's security.txt.
resource "google_compute_security_policy" "files" {
  name        = "${local.name}-files"
  description = "nexgile ${var.env}: paths ${var.host_name} never serves from its bucket"
  type        = "CLOUD_ARMOR_EDGE"

  rule {
    priority    = 1000
    action      = "deny(404)"
    description = "Build files, source maps and backslashes"
    match {
      expr {
        expression = "request.path.matches('^/(_headers\\\\.json|bundle-report\\\\.json)$') || (request.path.endsWith('.map') && !request.path.startsWith('/o/')) || request.path.contains('\\\\')"
      }
    }
  }

  rule {
    priority    = 1100
    action      = "deny(404)"
    description = "Dot paths, except /.well-known/security.txt"
    match {
      expr {
        expression = "request.path.contains('/.') && request.path != '/.well-known/security.txt'"
      }
    }
  }

  rule {
    priority    = 2147483647
    action      = "allow"
    description = "Everything else"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
  }
}

# One backend bucket per class of answer, named by its lifetime and a digest
# of its headers. Lifetime 0 keeps only what the object itself allows, and
# Cloud Storage marks a private object "private, max-age=0", so nothing.
resource "google_compute_backend_bucket" "files" {
  for_each                = local.classes
  name                    = "${local.name}-${each.key}"
  description             = "nexgile ${var.env}: ${var.bucket}, kept ${each.value[0].ttl} seconds at the edge"
  bucket_name             = var.bucket_name
  enable_cdn              = true
  compression_mode        = "AUTOMATIC"
  edge_security_policy    = google_compute_security_policy.files.id
  custom_response_headers = each.value[0].lines

  cdn_policy {
    cache_mode       = each.value[0].ttl == 0 ? "USE_ORIGIN_HEADERS" : "FORCE_CACHE_ALL"
    default_ttl      = each.value[0].ttl == 0 ? null : each.value[0].ttl
    client_ttl       = each.value[0].ttl == 0 ? null : each.value[0].ttl
    negative_caching = false
  }

  lifecycle {
    # The URL map moves to a new class before the old one goes.
    create_before_destroy = true

    precondition {
      condition     = can(regex("^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$", var.bucket_name))
      error_message = "On Google Cloud, bucket_name is the Cloud Storage bucket's name (object-storage's bucket_names)."
    }
  }
}

resource "google_compute_global_network_endpoint_group" "route" {
  for_each              = local.internet_origins
  name                  = "${local.name}-${each.key}"
  description           = "nexgile ${var.env}: ${each.value.host}"
  network_endpoint_type = "INTERNET_FQDN_PORT"
  default_port          = each.value.port
}

resource "google_compute_global_network_endpoint" "route" {
  for_each                      = local.internet_origins
  global_network_endpoint_group = google_compute_global_network_endpoint_group.route[each.key].id
  fqdn                          = each.value.host
  port                          = each.value.port
}

resource "google_compute_security_policy" "api" {
  count       = local.edge_here ? 1 : 0
  name        = "${local.name}-api-edge"
  description = "nexgile ${var.env}: OPS-13's per-IP limit on the API's paths (api-service's edge)"
  type        = "CLOUD_ARMOR"

  # Staging's load-test and penetration-test ranges skip the limit.
  dynamic "rule" {
    for_each = { for i, c in local.exempt_chunks : tostring(900 + i) => c }
    content {
      priority    = tonumber(rule.key)
      action      = "allow"
      description = "Load-test and penetration-test ranges (OPS-08, OPS-15)"
      match {
        versioned_expr = "SRC_IPS_V1"
        config {
          src_ip_ranges = rule.value
        }
      }
    }
  }

  rule {
    priority    = 1000
    action      = "throttle"
    description = "Per client address on the API's paths"
    match {
      expr {
        expression = local.api_path_expression
      }
    }
    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(${var.api_edge.rate_limit.status})"
      enforce_on_key = "IP"
      rate_limit_threshold {
        count        = var.api_edge.rate_limit.requests
        interval_sec = var.api_edge.rate_limit.window_seconds
      }
    }
  }

  rule {
    priority    = 2147483647
    action      = "allow"
    description = "Everything else"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
  }

  lifecycle {
    precondition {
      condition     = contains([403, 404, 429, 502], var.api_edge.rate_limit.status)
      error_message = "Cloud Armor refuses only with 403, 404, 429 or 502."
    }
  }
}

# Routed paths are never cached; the load balancer passes every header, and
# WebSocket upgrades, unchanged.
resource "google_compute_backend_service" "route" {
  for_each              = local.internet_origins
  name                  = "${local.name}-${each.key}"
  description           = "nexgile ${var.env}: ${each.value.url}"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTPS"
  timeout_sec           = each.value.websocket ? 3600 : 60
  enable_cdn            = false
  security_policy       = local.edge_here && each.value.url == var.api_origin_url ? google_compute_security_policy.api[0].id : null

  backend {
    group = google_compute_global_network_endpoint_group.route[each.key].id
  }

  log_config {
    enable      = true
    sample_rate = 1
  }

  depends_on = [google_compute_global_network_endpoint.route]
}

resource "google_compute_url_map" "this" {
  name        = local.name
  description = "nexgile ${var.env}: ${var.host_name}"

  # Any other host (the bare address included) goes to host_name.
  default_url_redirect {
    host_redirect          = var.host_name
    https_redirect         = true
    redirect_response_code = "MOVED_PERMANENTLY_DEFAULT"
    strip_query            = false
  }

  host_rule {
    hosts        = [var.host_name]
    path_matcher = "site"
  }

  path_matcher {
    name            = "site"
    default_service = google_compute_backend_bucket.files[local.class_key["prefix:/"]].id

    dynamic "route_rules" {
      for_each = local.routed
      content {
        priority = tonumber(route_rules.key)
        service  = route_rules.value.origin.api ? var.api_load_balancer.id : google_compute_backend_service.route[route_rules.value.origin.key].id
        match_rules {
          full_path_match = route_rules.value.full
          prefix_match    = route_rules.value.prefix
        }
        # An origin over the internet gets its own host name; the API's own
        # backend service keeps host_name.
        dynamic "route_action" {
          for_each = route_rules.value.origin.api && route_rules.value.rewrite == null ? [] : [route_rules.value]
          content {
            url_rewrite {
              host_rewrite        = route_action.value.origin.api ? null : route_action.value.origin.host
              path_prefix_rewrite = route_action.value.rewrite
            }
          }
        }
      }
    }

    dynamic "route_rules" {
      for_each = local.files
      content {
        priority = tonumber(route_rules.key)
        service  = google_compute_backend_bucket.files[route_rules.value.service].id
        match_rules {
          full_path_match = route_rules.value.full
          prefix_match    = route_rules.value.prefix
          regex_match     = route_rules.value.regex
        }
        dynamic "route_action" {
          for_each = route_rules.value.rewrite == null ? [] : [route_rules.value]
          content {
            url_rewrite {
              path_prefix_rewrite = route_action.value.regex == null ? route_action.value.rewrite : null
              dynamic "regex_rewrite" {
                for_each = route_action.value.regex == null ? [] : [route_action.value]
                content {
                  path_pattern      = route_action.value.regex
                  path_substitution = route_action.value.rewrite
                }
              }
            }
          }
        }
      }
    }
  }

  lifecycle {
    precondition {
      condition     = local.headers_valid
      error_message = "headers_file must hold a JSON map of path patterns starting with / to maps of header names to string values, as the web build writes it."
    }
    precondition {
      condition     = local.patterns_supported && local.routes_supported
      error_message = "On Google Cloud, header and route path patterns must be exact paths or prefixes ending in one *: the load balancer applies them per route rule."
    }
    precondition {
      # Google adds at most 16 custom response headers, 8 KB in all (names and
      # values as written, braces doubled).
      condition     = alltrue([for c in values(local.class_of) : length(c.headers) <= 16 && c.size <= 8192])
      error_message = "A path of headers_file gets more than the 16 headers, or 8 KB of headers, that Google's load balancer can add."
    }
    precondition {
      condition     = var.api_load_balancer == null || can(regex("^(https://www\\.googleapis\\.com/compute/v1/)?projects/[^/]+/global/backendServices/[a-z]([-a-z0-9]*[a-z0-9])?$", var.api_load_balancer.id))
      error_message = "On Google Cloud, api_load_balancer is { id = the API's global backend service } (api-service's load_balancer)."
    }
  }
}

# http:// is always redirected to https://.
resource "google_compute_url_map" "redirect" {
  name        = "${local.name}-redirect"
  description = "nexgile ${var.env}: http://${var.host_name} to https://"

  default_url_redirect {
    https_redirect         = true
    redirect_response_code = "MOVED_PERMANENTLY_DEFAULT"
    strip_query            = false
  }
}

resource "google_compute_ssl_policy" "this" {
  name            = local.name
  description     = "nexgile ${var.env}: TLS ${var.minimum_tls_version} or later"
  min_tls_version = var.minimum_tls_version == "1.3" ? "TLS_1_3" : "TLS_1_2"
  # TLS 1.3 alone needs Google's RESTRICTED profile.
  profile = var.minimum_tls_version == "1.3" ? "RESTRICTED" : "MODERN"
}

resource "google_compute_target_https_proxy" "this" {
  name                             = local.name
  description                      = "nexgile ${var.env}: ${var.host_name}"
  url_map                          = google_compute_url_map.this.id
  certificate_manager_certificates = [var.certificate_id]
  ssl_policy                       = google_compute_ssl_policy.this.id
  quic_override                    = "ENABLE"

  lifecycle {
    precondition {
      condition     = can(regex("^(//certificatemanager\\.googleapis\\.com/)?projects/[^/]+/locations/global/certificates/[^/]+$", var.certificate_id))
      error_message = "On Google Cloud, certificate_id is a global Certificate Manager certificate (dns-tls's certificate_ids)."
    }
  }
}

resource "google_compute_target_http_proxy" "redirect" {
  name        = "${local.name}-redirect"
  description = "nexgile ${var.env}: http://${var.host_name}"
  url_map     = google_compute_url_map.redirect.id
}

resource "google_compute_global_address" "this" {
  for_each    = toset(["IPV4", "IPV6"])
  name        = "${local.name}-${lower(each.key)}"
  description = "nexgile ${var.env}: ${var.host_name}"
  ip_version  = each.key
  labels      = local.labels
}

resource "google_compute_global_forwarding_rule" "this" {
  for_each              = { for p in setproduct(["IPV4", "IPV6"], ["443", "80"]) : "${lower(p[0])}-${p[1]}" => { version = p[0], port = p[1] } }
  name                  = "${local.name}-${each.key}"
  description           = "nexgile ${var.env}: ${var.host_name}"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_protocol           = "TCP"
  ip_address            = google_compute_global_address.this[each.value.version].id
  port_range            = each.value.port
  target                = each.value.port == "443" ? google_compute_target_https_proxy.this.id : google_compute_target_http_proxy.redirect.id
  labels                = local.labels
}

locals {
  outputs = {
    api_cdn_origin_id = null
    cdn_host_name     = google_compute_global_address.this["IPV4"].address
    dns_records = [
      { type = "A", values = [google_compute_global_address.this["IPV4"].address] },
      { type = "AAAA", values = [google_compute_global_address.this["IPV6"].address] },
    ]
  }
}
