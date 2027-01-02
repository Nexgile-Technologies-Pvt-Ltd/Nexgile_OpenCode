# Azure implementation of the cdn-static-site module (OPS-02 M2): an endpoint
# of the environment's Front Door Premium profile (dns-tls/azure makes the
# profile and the custom domain, whose id is certificate_id) in front of the
# web-static or web-frames site (object-storage/azure: each the static website
# of an account of its own, which admits Front Door only through Private
# Link). Routed paths go to their origins uncached; the API's Private Link
# Service (api-service/azure's load_balancer) is reached through Private Link
# too, so the API has no address on the internet.
#
# Front Door runs no code per request, so what CloudFront's two functions do
# on AWS is written into a rule set here, the way web:serve answers
# (scripts/__tests__/cdn-frontdoor.test.ts replays the rules against it):
# - which file a path gets: / is the default document; on web-static a path
#   under /o/ (its last part may be a name like Basket.Service), or one with no
#   file extension outside /assets/ and /button/, with no dot segment is a
#   shell route and gets index.html. Build files, source maps, dot paths
#   (except /.well-known/security.txt), paths with a backslash or NUL, and
#   paths that do not decode are rewritten to a name no deploy writes, so the
#   site answers 404 even if a deploy left one of them there;
# - which headers and edge lifetime it gets, by the path as asked (as
#   web:serve and CloudFront's behaviors pick them, so a shell route gets its
#   own path's): the build's _headers.json, as security-headers.ts reads it,
#   resolved per class of paths (exact paths, and prefixes ending in one *, as
#   the web build writes them), each class one or more rules whose conditions
#   no other class meets, so no header is set twice;
# - Set-Cookie is removed on the frames host (WEB-13).
# Front Door matches a request path without its leading slash, and a rule
# takes at most five actions and ten conditions; a rule set holds at most
# 100 rules, and a header value at most 640 characters.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  name = "nexgile-${var.env}-${var.bucket}"
  # Front Door's rule set and firewall policy names are letters and digits.
  compact  = "nexgile${var.env}${replace(var.bucket, "-", "")}"
  location = data.azurerm_resource_group.env.location

  # dns-tls/azure's custom domain: .../profiles/<profile>/customDomains/<name>
  # (azurerm refuses any other id where a resource takes it).
  profile_id = try(regex("(?i)^(/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Cdn/profiles/[^/]+)/customDomains/[^/]+$", var.certificate_id)[0], null)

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
  # Exact paths, or one * at the end: the classes below are made of those.
  patterns_supported = alltrue([for p in local.patterns : !strcontains(trimsuffix(p, "*"), "*")])
  routes_supported   = alltrue([for r in local.routes : !strcontains(trimsuffix(r.path_pattern, "*"), "*")])

  # The paths a route leaves to the site (/.well-known/security.txt).
  route_exceptions = distinct(flatten([for r in local.routes : r.except]))

  # Path classes: exact paths (the table's, the cache rules', the documents,
  # the route exceptions) and prefixes (the table's and the cache rules'
  # patterns ending in *, and / for everything else), longest first.
  exact_paths = distinct(concat(
    [for p in local.patterns : p if !endswith(p, "*")],
    [for r in local.cache_rules : r.path_pattern if !endswith(r.path_pattern, "*")],
    ["/${local.default_document}"],
    local.fallback_document == null ? [] : ["/${local.fallback_document}"],
    local.route_exceptions,
  ))
  prefixes = [for k in reverse(sort(distinct(concat(
    ["00001/"],
    [for p in local.patterns : format("%05d%s", length(trimsuffix(p, "*")), trimsuffix(p, "*")) if endswith(p, "*")],
    [for r in local.cache_rules : format("%05d%s", length(trimsuffix(r.path_pattern, "*")), trimsuffix(r.path_pattern, "*")) if endswith(r.path_pattern, "*")],
  )))) : substr(k, 5, -1)]

  # The headers each class gets: every pattern that matches it, in the file's
  # order, a later value replacing an earlier one (names compared without
  # case, as the CloudFront Function does).
  exact_headers  = { for e in local.exact_paths : e => [for k, h in merge([for p in local.patterns : { for n, v in local.table[p] : lower(n) => { name = n, value = tostring(v) } } if p == e || (endswith(p, "*") && startswith(e, trimsuffix(p, "*")))]...) : h] }
  prefix_headers = { for c in local.prefixes : c => [for k, h in merge([for p in local.patterns : { for n, v in local.table[p] : lower(n) => { name = n, value = tostring(v) } } if endswith(p, "*") && startswith(c, trimsuffix(p, "*"))]...) : h] }

  # How long the edge keeps each class, from its cache rule's max-age (an
  # exact rule before the longest prefix rule), none for no-cache. Anything no
  # rule names (shell routes among it) is never kept.
  rule_ttls = { for r in local.cache_rules : r.path_pattern => try(tonumber(regex("max-age=([0-9]+)", r.cache_control)[0]), 0) }
  exact_ttls = { for e in local.exact_paths : e => try(tonumber(split(" ", reverse(sort([
    for q, t in local.rule_ttls : format("%05d %d", q == e ? 99999 : length(q), t) if q == e || (endswith(q, "*") && startswith(e, trimsuffix(q, "*")))
  ]))[0])[1]), 0) }
  prefix_ttls = { for c in local.prefixes : c => try(tonumber(split(" ", reverse(sort([
    for q, t in local.rule_ttls : format("%05d %d", length(q), t) if endswith(q, "*") && startswith(c, trimsuffix(q, "*"))
  ]))[0])[1]), 0) }

  # A path Front Door compares: without the leading slash.
  rel = { for p in concat(local.exact_paths, local.prefixes) : p => trimprefix(p, "/") }

  # A % that does not start an escape: the path does not decode. web:serve
  # answers 400 before anything else; Front Door rewrites it to refused_path
  # (404), and no other rewrite applies to it.
  malformed = { match = "path", operator = "RegEx", values = ["%([^0-9A-Fa-f]|[0-9A-Fa-f][^0-9A-Fa-f]|[0-9A-Fa-f]?$)"], transforms = [] }

  # web:serve's shell route, on the decoded path (no leading slash): no
  # segment starts with a dot (an empty one may come between), and it is a page
  # of an organisation (o/...) or its last segment has no extension (letters
  # and digits behind its last dot); a path under /assets/ or /button/ never is one (a second condition,
  # since Front Door's regular expressions are not documented to look ahead).
  shell_regex = "^(o/(([^/.][^/]*)?/)*[^/.][^/]*|(([^/.][^/]*)?/)*([^/.]+|[^/.][^/]*\\.([^/.]*[^/.A-Za-z0-9][^/.]*)?))/?$"
  shell = local.fallback_document == null ? [] : [
    { match = "path", operator = "RegEx", values = [local.shell_regex], transforms = ["UrlDecode"] },
    { match = "path", operator = "NotBeginsWith", values = ["assets/", "button/"], transforms = ["UrlDecode"] },
    merge(local.malformed, { operator = "NotRegEx" }),
  ]
  # The ways a path is not a shell route, one per rule (a rule's conditions
  # must all hold). A path that does not decode has its own rule.
  not_shell = local.fallback_document == null ? [[]] : [
    [{ match = "path", operator = "NotRegEx", values = [local.shell_regex], transforms = ["UrlDecode"] }],
    [{ match = "path", operator = "BeginsWith", values = ["assets/", "button/"], transforms = ["UrlDecode"] }],
  ]
  # / alone, with or without a query.
  root_regex = "^https?://[^/?#]+/?(\\?.*)?$"
  root       = [{ match = "url", operator = "RegEx", values = [local.root_regex], transforms = [] }]

  # What web:serve never serves from the build, as request.js.tftpl lists it.
  # None of them is a shell route or /, so no two rewrites apply to a path.
  refused = concat(
    [[{ match = "path", operator = "Equal", values = ["_headers.json", "bundle-report.json"], transforms = ["UrlDecode"] }]],
    # A page of an organisation may end like one: the name of a component.
    [for alt in local.not_shell : concat([{ match = "path", operator = "EndsWith", values = [".map"], transforms = ["UrlDecode"] }], alt)],
    # A backslash (as sent or encoded) or an encoded NUL, unless the path is a
    # shell route: web:serve and CloudFront give those index.html.
    [for alt in local.not_shell : concat([{ match = "path", operator = "Contains", values = ["\\"], transforms = ["UrlDecode"] }], alt)],
    [for alt in local.not_shell : concat([{ match = "path", operator = "Contains", values = ["%00"], transforms = [] }], alt)],
    [[local.malformed]],
    # A dot segment, decoded (/%2Evite/ too), except RFC 9116's file.
    [[
      { match = "path", operator = "RegEx", values = ["(^|/)\\."], transforms = ["UrlDecode"] },
      { match = "path", operator = "NotEqual", values = [".well-known/security.txt"], transforms = [] },
    ]],
  )
  # A blob name no deploy writes (web:serve refuses every dot path), so the
  # site answers 404.
  refused_path = "/.nexgile-refused"

  # One class per exact path and per prefix: the conditions that pick it out
  # and only it, its edge lifetime and its headers.
  class_list = concat(
    [for e in local.exact_paths : {
      key = "exact:${e}"
      # / itself has no path to compare: its URL is.
      conditions = e == "/" ? local.root : [{ match = "path", operator = "Equal", values = [local.rel[e]], transforms = [] }]
      ttl        = local.exact_ttls[e]
      headers    = local.exact_headers[e]
    }],
    [for c in local.prefixes : {
      key = "prefix:${c}"
      conditions = concat(
        c == "/" ? [] : [{ match = "path", operator = "BeginsWith", values = [local.rel[c]], transforms = [] }],
        [for longer in [[for l in local.prefixes : local.rel[l] if l != c && startswith(l, c)]] : { match = "path", operator = "NotBeginsWith", values = longer, transforms = [] } if length(longer) > 0],
        [for exact in [[for e in local.exact_paths : local.rel[e] if startswith(e, c) && e != "/"]] : { match = "path", operator = "NotEqual", values = exact, transforms = [] } if length(exact) > 0],
        c == "/" && contains(local.exact_paths, "/") ? [{ match = "url", operator = "NotRegEx", values = [local.root_regex], transforms = [] }] : [],
      )
      ttl     = local.prefix_ttls[c]
      headers = local.prefix_headers[c]
    }],
  )

  caching = { for c in local.class_list : c.key => {
    behaviour = c.ttl == 0 ? "Disabled" : "OverrideAlways"
    # d.hh:mm:ss, or hh:mm:ss under a day (Front Door refuses a leading 0.).
    duration = c.ttl == 0 ? null : format("%s%02d:%02d:%02d", c.ttl >= 86400 ? "${floor(c.ttl / 86400)}." : "", floor(c.ttl % 86400 / 3600), floor(c.ttl % 3600 / 60), c.ttl % 60)
  } }

  # The rule set, in order. A class's caching and headers are split into
  # rules of at most five actions with the same conditions.
  class_rules = flatten([for i, c in local.class_list : [
    for j in range(ceil((1 + length(c.headers)) / 5)) : {
      kind       = "class${i}part${j}"
      conditions = c.conditions
      rewrite    = null
      caching    = j == 0 ? local.caching[c.key] : null
      set        = slice(c.headers, max(0, j * 5 - 1), min(length(c.headers), j * 5 + 4))
      delete     = []
    }
  ]])
  rules = concat(
    [for i, conditions in local.refused : { kind = "refused${i}", conditions = conditions, rewrite = local.refused_path, caching = null, set = [], delete = [] }],
    [{ kind = "root", conditions = local.root, rewrite = "/${local.default_document}", caching = null, set = [], delete = [] }],
    local.fallback_document == null ? [] : [{ kind = "shell", conditions = local.shell, rewrite = "/${local.fallback_document}", caching = null, set = [], delete = [] }],
    local.class_rules,
    length(local.removed_response_headers) == 0 ? [] : [{ kind = "removed", conditions = [], rewrite = null, caching = null, set = [], delete = local.removed_response_headers }],
  )

  # Headers Front Door's rules may not change, and its own server variables
  # ({name}), which a value cannot escape.
  reserved_headers = ["connection", "content-length", "transfer-encoding", "last-modified", "via", "forwarded", "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "x-azure-ref"]
  header_names     = distinct(flatten([for c in local.class_list : [for h in c.headers : lower(h.name)]]))
  headers_allowed = alltrue([for c in local.class_list : alltrue([for h in c.headers : length(h.value) <= 640 && !strcontains(h.value, "{") && !strcontains(h.value, "}")])]) && alltrue([
    for n in local.header_names : !contains(local.reserved_headers, n) && !startswith(n, "x-ec") && !startswith(n, "x-fd")
  ])

  # One origin group per distinct route URL: https://host[:port][/path].
  route_origin_urls = distinct([for r in local.routes : r.origin_url])
  route_origins = { for i, url in local.route_origin_urls : url => {
    key  = "route-${i}"
    host = regex("^https://([^/:]+)", url)[0]
    port = try(tonumber(regex("^https://[^/:]+:([0-9]+)", url)[0]), 443)
    path = trimsuffix(try(regex("^https://[^/]+(/.*)$", url)[0], ""), "/")
    # The API's Private Link Service (api-service/azure's load_balancer).
    private = var.api_load_balancer != null && url == var.api_origin_url
  } }

  # OPS-13 step 5 in Front Door's web application firewall, the only place
  # that sees the client's address (SocketAddr: the connection's own, which a
  # client cannot forge with X-Forwarded-For): the per-IP limit on the API's
  # paths, which the exempt ranges skip. Front Door answers a rate-limit block
  # with 429 and can send no 413, so the body limit stays with platform-api's
  # own limit, as on Google Cloud.
  api_path_regex = "^(https?://[^/]+)?/(${join("|", [for r in local.api_routes : endswith(r.path_pattern, "*") ? replace(trimprefix(trimsuffix(r.path_pattern, "*"), "/"), ".", "\\.") : "${replace(trimprefix(r.path_pattern, "/"), ".", "\\.")}([?#]|$)"])})"

  # The types Front Door compresses that the build serves.
  compressed_types = ["text/html", "text/css", "text/plain", "text/javascript", "application/javascript", "application/json", "image/svg+xml", "application/xml"]
}

resource "azurerm_cdn_frontdoor_endpoint" "this" {
  name                     = local.name
  cdn_frontdoor_profile_id = local.profile_id
  tags                     = local.tags

  lifecycle {
    precondition {
      # The custom domain's TLS policy (dns-tls/azure) is Front Door's only
      # one: TLS 1.2 and later.
      condition     = var.minimum_tls_version == "1.2"
      error_message = "On Azure, minimum_tls_version must be 1.2: a Front Door custom domain's minimum is TLS 1.2, and it admits TLS 1.3 as well."
    }
  }
}

# ── The site, over Private Link ──────────────────────────────────────────────

resource "azurerm_cdn_frontdoor_origin_group" "site" {
  name                     = "${local.name}-site"
  cdn_frontdoor_profile_id = local.profile_id
  session_affinity_enabled = false

  # One origin: no health probe, so Front Door never marks it down by itself.
  load_balancing {}
}

resource "azurerm_cdn_frontdoor_origin" "site" {
  name                           = "${local.name}-site"
  cdn_frontdoor_origin_group_id  = azurerm_cdn_frontdoor_origin_group.site.id
  enabled                        = true
  host_name                      = var.origin.host
  origin_host_header             = var.origin.host
  http_port                      = 80
  https_port                     = 443
  certificate_name_check_enabled = true
  priority                       = 1
  weight                         = 1000

  # The site's account admits no address but the deploy job's; Front Door
  # reaches its website (sub-resource web) through a private endpoint, which
  # the account's owner approves once (docs/cloud/infrastructure.md).
  private_link {
    location               = local.location
    private_link_target_id = var.origin.private_link_target_id
    target_type            = "web"
    request_message        = "nexgile ${var.env}: Front Door reads ${var.bucket} for ${var.host_name}"
  }

  lifecycle {
    precondition {
      condition     = can(regex("(?i)^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Storage/storageAccounts/[a-z0-9]{3,24}$", var.origin.private_link_target_id))
      error_message = "On Azure, origin is object-storage's cdn_origins[bucket]: the site's website host and its storage account's id (private_link_target_id), which Front Door reaches through Private Link."
    }
  }
}

# ── Routed paths ─────────────────────────────────────────────────────────────

resource "azurerm_cdn_frontdoor_origin_group" "route" {
  for_each                 = { for url, o in local.route_origins : o.key => o }
  name                     = "${local.name}-${each.key}"
  cdn_frontdoor_profile_id = local.profile_id
  session_affinity_enabled = false

  load_balancing {}
}

resource "azurerm_cdn_frontdoor_origin" "route" {
  for_each                       = { for url, o in local.route_origins : o.key => o }
  name                           = "${local.name}-${each.key}"
  cdn_frontdoor_origin_group_id  = azurerm_cdn_frontdoor_origin_group.route[each.key].id
  enabled                        = true
  host_name                      = each.value.host
  origin_host_header             = each.value.host
  http_port                      = 80
  https_port                     = each.value.port
  certificate_name_check_enabled = true
  priority                       = 1
  weight                         = 1000

  # The API's Private Link Service: api-service/azure's internal load
  # balancer answers HTTP on port 80 inside the private connection (the
  # service has no certificate a public CA signed, which Front Door would
  # require over HTTPS), as Google's load balancer reaches its backends.
  dynamic "private_link" {
    for_each = each.value.private ? [var.api_load_balancer.id] : []
    content {
      location               = local.location
      private_link_target_id = private_link.value
      request_message        = "nexgile ${var.env}: Front Door reaches the API for ${var.host_name}"
    }
  }

  lifecycle {
    precondition {
      condition     = !each.value.private || can(regex("(?i)^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Network/privateLinkServices/[^/]+$", var.api_load_balancer.id))
      error_message = "On Azure, api_load_balancer is { id = the API's Private Link Service id } (api-service's load_balancer)."
    }
  }
}

# ── The site's rules: web:serve's answers, headers and edge lifetimes ───────

resource "azurerm_cdn_frontdoor_rule_set" "site" {
  name                     = local.compact
  cdn_frontdoor_profile_id = local.profile_id

  lifecycle {
    precondition {
      condition     = local.headers_valid
      error_message = "headers_file must hold a JSON map of path patterns starting with / to maps of header names to string values, as the web build writes it."
    }
    precondition {
      condition     = local.patterns_supported && local.routes_supported
      error_message = "On Azure, a header pattern or route path is an exact path or a prefix ending in one *, as the web build writes them."
    }
    precondition {
      condition     = local.headers_allowed
      error_message = "On Azure, a header value has at most 640 characters and no { or } (Front Door reads {name} as one of its variables), and Front Door's own headers (Via, X-Forwarded-*, Content-Length, x-fd-*, ...) cannot be set."
    }
    precondition {
      condition     = length(local.rules) <= 100
      error_message = "The headers of headers_file need more than the 100 rules a Front Door rule set holds."
    }
    precondition {
      condition     = alltrue([for c in local.class_list : c.ttl <= 366 * 86400])
      error_message = "Front Door keeps a file at most 366 days: a cache rule's max-age is longer."
    }
  }
}

resource "azurerm_cdn_frontdoor_rule" "site" {
  for_each                  = { for i, r in local.rules : format("%03d", i) => r }
  name                      = each.value.kind
  cdn_frontdoor_rule_set_id = azurerm_cdn_frontdoor_rule_set.site.id
  order                     = tonumber(each.key) + 1
  behaviour_on_match        = "Continue"

  dynamic "conditions" {
    for_each = length(each.value.conditions) == 0 ? [] : [each.value.conditions]
    content {
      dynamic "request_path" {
        for_each = [for c in conditions.value : c if c.match == "path"]
        content {
          operator   = request_path.value.operator
          values     = request_path.value.values
          transforms = request_path.value.transforms
        }
      }
      dynamic "request_url" {
        for_each = [for c in conditions.value : c if c.match == "url"]
        content {
          operator = request_url.value.operator
          values   = request_url.value.values
        }
      }
    }
  }

  actions {
    dynamic "url_rewrite" {
      for_each = each.value.rewrite == null ? [] : [each.value.rewrite]
      content {
        source_pattern                  = "/"
        destination_path                = url_rewrite.value
        preserve_unmatched_path_enabled = false
      }
    }
    dynamic "route_configuration_override" {
      for_each = each.value.caching == null ? [] : [each.value.caching]
      content {
        caching {
          behaviour              = route_configuration_override.value.behaviour
          duration               = route_configuration_override.value.duration
          query_string_behaviour = route_configuration_override.value.behaviour == "Disabled" ? null : "IgnoreQueryString"
          compression_enabled    = route_configuration_override.value.behaviour == "Disabled" ? null : true
        }
      }
    }
    dynamic "modify_response_header" {
      for_each = each.value.set
      content {
        operator     = "Overwrite"
        header_name  = modify_response_header.value.name
        header_value = modify_response_header.value.value
      }
    }
    dynamic "modify_response_header" {
      for_each = each.value.delete
      content {
        operator    = "Delete"
        header_name = modify_response_header.value
      }
    }
  }
}

# ── Routes on host_name ──────────────────────────────────────────────────────

resource "azurerm_cdn_frontdoor_route" "site" {
  name                            = "${local.name}-site"
  cdn_frontdoor_endpoint_id       = azurerm_cdn_frontdoor_endpoint.this.id
  cdn_frontdoor_origin_group_id   = azurerm_cdn_frontdoor_origin_group.site.id
  cdn_frontdoor_origin_ids        = [azurerm_cdn_frontdoor_origin.site.id]
  cdn_frontdoor_rule_set_ids      = [azurerm_cdn_frontdoor_rule_set.site.id]
  cdn_frontdoor_custom_domain_ids = [var.certificate_id]
  enabled                         = true
  # The paths a route leaves to the site match more closely than the route's
  # own patterns, which Front Door prefers.
  patterns_to_match      = concat(["/*"], local.route_exceptions)
  supported_protocols    = ["Http", "Https"]
  https_redirect_enabled = true
  forwarding_protocol    = "HttpsOnly"
  link_to_default_domain = false

  # The rules set each class's lifetime; the query string never reaches the
  # site or the cache key.
  cache {
    query_string_caching_behavior = "IgnoreQueryString"
    compression_enabled           = true
    content_types_to_compress     = local.compressed_types
  }

  depends_on = [azurerm_cdn_frontdoor_rule.site]
}

# Never cached (no cache block): WebSockets need that too, since Front Door
# does not pass Upgrade on a route that caches.
resource "azurerm_cdn_frontdoor_route" "route" {
  for_each                        = { for url, o in local.route_origins : o.key => merge(o, { url = url }) }
  name                            = "${local.name}-${each.key}"
  cdn_frontdoor_endpoint_id       = azurerm_cdn_frontdoor_endpoint.this.id
  cdn_frontdoor_origin_group_id   = azurerm_cdn_frontdoor_origin_group.route[each.key].id
  cdn_frontdoor_origin_ids        = [azurerm_cdn_frontdoor_origin.route[each.key].id]
  cdn_frontdoor_custom_domain_ids = [var.certificate_id]
  cdn_frontdoor_origin_path       = each.value.path == "" ? null : each.value.path
  enabled                         = true
  patterns_to_match               = [for r in local.routes : r.path_pattern if r.origin_url == each.value.url]
  supported_protocols             = ["Http", "Https"]
  https_redirect_enabled          = true
  forwarding_protocol             = each.value.private ? "HttpOnly" : "HttpsOnly"
  link_to_default_domain          = false
}

resource "azurerm_cdn_frontdoor_custom_domain_association" "this" {
  cdn_frontdoor_custom_domain_id = var.certificate_id
  cdn_frontdoor_route_ids        = concat([azurerm_cdn_frontdoor_route.site.id], [for k in sort(keys(azurerm_cdn_frontdoor_route.route)) : azurerm_cdn_frontdoor_route.route[k].id])
}

# ── Web application firewall ─────────────────────────────────────────────────

# Microsoft's bot rule set blocks known bad addresses, as AWS's IP reputation
# list does there. The default rule set only logs: its SQL and script rules
# read bodies, and the API's JSON carries code and chat text (AWS leaves its
# common rule set out for the same reason). Then OPS-13's per-IP limit.
resource "azurerm_cdn_frontdoor_firewall_policy" "this" {
  name                       = local.compact
  resource_group_name        = data.azurerm_resource_group.env.name
  sku_name                   = "Premium_AzureFrontDoor"
  enabled                    = true
  mode                       = "Prevention"
  request_body_check_enabled = true
  tags                       = local.tags

  managed_rule {
    type    = "Microsoft_BotManagerRuleSet"
    version = "1.1"
    action  = "Block"
  }

  managed_rule {
    type    = "Microsoft_DefaultRuleSet"
    version = "2.2"
    action  = "Log"
  }

  dynamic "custom_rule" {
    for_each = var.api_edge == null ? {} : { apiratelimit = var.api_edge.rate_limit }
    content {
      name                           = custom_rule.key
      enabled                        = true
      priority                       = 100
      type                           = "RateLimitRule"
      action                         = "Block"
      rate_limit_duration_in_minutes = custom_rule.value.window_seconds / 60
      rate_limit_threshold           = custom_rule.value.requests

      match_condition {
        match_variable = "RequestUri"
        operator       = "RegEx"
        match_values   = [local.api_path_regex]
      }

      # Staging's load-test and penetration-test ranges (OPS-08, OPS-15).
      dynamic "match_condition" {
        for_each = length(custom_rule.value.exempt_cidrs) == 0 ? [] : [custom_rule.value.exempt_cidrs]
        content {
          match_variable     = "SocketAddr"
          operator           = "IPMatch"
          negation_condition = true
          match_values       = match_condition.value
        }
      }
    }
  }

  lifecycle {
    precondition {
      condition     = var.api_edge == null || try(var.api_edge.rate_limit.status == 429 && contains([60, 300], var.api_edge.rate_limit.window_seconds), false)
      error_message = "On Azure, api_edge's rate limit answers 429 over one or five minutes: what Front Door's web application firewall sends for a rate-limit block."
    }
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
    api_cdn_origin_id = null
    cdn_host_name     = azurerm_cdn_frontdoor_endpoint.this.host_name
    dns_records       = [{ type = "CNAME", values = [azurerm_cdn_frontdoor_endpoint.this.host_name] }]
  }
}
