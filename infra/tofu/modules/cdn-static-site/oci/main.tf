# Oracle Cloud implementation of the cdn-static-site module (OPS-02 M2).
#
# OCI has no first-party CDN. The edge here is the closest OCI-native design:
# a public flexible load balancer on a reserved address in the environment's
# public subnet (network/oci), with a web application firewall attached:
# - HTTPS only: port 80 answers 301 to https:// (a rule set); port 443 serves
#   host_name's certificate from OCI's Certificates service, TLS 1.2 and 1.3
#   (or 1.3 alone, minimum_tls_version) with forward-secret AEAD ciphers only;
# - the routed paths (the API's /api/*, /mcp and /.well-known/* but
#   security.txt) go by a routing policy to the API's private load balancer
#   (api-service/oci's load_balancer), over TLS inside the network, so the API
#   has no address on the internet; nothing caches them, since nothing on this
#   edge caches at all;
# - OPS-13's edge (api_edge), on the firewall, since only this load balancer
#   sees the client's address: 413 for a Content-Length above the body limit,
#   and 429 above the per-IP rate on the API's paths, except from staging's
#   exempt ranges;
# - Set-Cookie is removed from every answer on the frames host (WEB-13);
# - the load balancer's access and error logs (the access log names the
#   firewall rule that refused a request), kept 90 days.
#
# What OCI cannot do here is refused, not dropped:
# - the site itself (terraform_data.site_origin). A load balancer's backends
#   are addresses, and Object Storage answers a bucket that is not public only
#   to a signed request (through its private endpoints too) or to a
#   pre-authenticated request, whose URL is a bearer secret that would sit in
#   OpenTofu's state. Nothing OCI-native signs a request, maps a path to a file
#   (/ to the default document, a shell route to index.html, a build file to
#   404), sets _headers.json's headers by path or keeps an edge copy of the
#   bucket's files only: Web Application Acceleration, the load balancer's
#   cache, caches by the origin's Cache-Control on every path and cannot leave
#   the routed paths out. Until #416 decides what reads the bucket (a Function
#   behind API Gateway, or web:serve in the cluster, as its own workload
#   identity; or a pre-authenticated request as an exception), the plan stops
#   here. That reader joins the site backend set and answers as web:serve does
#   (documents, fallback, headers, Cache-Control for browsers).
# - path_routes, and an API origin without api_load_balancer: a backend is an
#   address in the network, never a URL.

data "oci_core_vcns" "env" {
  compartment_id = local.compartment
  display_name   = "nexgile-${var.env}"

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
  }
}

locals {
  # Empty without var.oci, so the network lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
  name        = "nexgile-${var.env}-${var.bucket}"

  cert_pattern = "^ocid1\\.certificate\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  lb_pattern   = "^ocid1\\.loadbalancer\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"

  # network/oci's network and public subnets (regional): nexgile-<env> and
  # nexgile-<env>-public-<zone>, the first by name.
  vcn_id         = try(one(data.oci_core_vcns.env.virtual_networks).id, "")
  public_subnets = { for s in data.oci_core_subnets.public.subnets : s.display_name => s }
  subnet         = try(local.public_subnets[sort(keys(local.public_subnets))[0]], null)

  # The API's private load balancer, by the address the network gives it, and
  # the group it is in (api-service/oci's nexgile-<env>-<name>-lb).
  api      = var.api_load_balancer != null
  api_lb   = local.api ? try(one(data.oci_load_balancer_load_balancers.api[0].load_balancers), null) : null
  api_ip   = try([for a in local.api_lb.ip_address_details : a.ip_address if !a.is_public][0], "")
  api_nsgs = try(tolist(local.api_lb.network_security_group_ids), [])
  api_nsg  = try(local.api_nsgs[0], "")
  api_port = var.api_origin_url == null ? 443 : try(tonumber(regex(":([0-9]+)/?$", var.api_origin_url)[0]), 443)

  # minimum_tls_version: OCI's predefined suites of ECDHE key exchange and
  # AEAD ciphers only.
  tls = var.minimum_tls_version == "1.3" ? {
    protocols    = ["TLSv1.3"]
    cipher_suite = "oci-tls-13-ssl-cipher-suite-v3"
    } : {
    protocols    = ["TLSv1.2", "TLSv1.3"]
    cipher_suite = "oci-tls-12-13-ssl-cipher-suite-v3"
  }
  # The gateway's WebSockets under /api/ stay open an hour.
  idle_timeout = length(local.api_routes) > 0 ? 3600 : 60

  # The routing policy, on the path as asked: the paths a route leaves to the
  # site first, then the API's routes. Any other path is the site's.
  route_exceptions = distinct(flatten([for r in local.api_routes : r.except]))
  routing_rules = concat(
    length(local.route_exceptions) == 0 ? [] : [{
      name        = "site_paths"
      condition   = "any(${join(", ", [for p in local.route_exceptions : "http.request.url.path eq '${p}'"])})"
      backend_set = "site"
    }],
    length(local.api_routes) == 0 ? [] : [{
      name        = "api_routes"
      condition   = "any(${join(", ", [for r in local.api_routes : endswith(r.path_pattern, "*") ? "http.request.url.path sw '${trimsuffix(r.path_pattern, "*")}'" : "http.request.url.path eq '${r.path_pattern}'"])})"
      backend_set = "api"
    }],
  )

  # OPS-13 step 5 on the firewall (JMESPath). The body limit is a
  # Content-Length above max_body.bytes on every path, as on AWS: the firewall
  # inspects at most 8 KB of a body, so a body sent without Content-Length is
  # left to platform-api's own limit. The per-IP limit counts the API's paths,
  # as AWS's scope-down does, and skips staging's exempt ranges.
  api_paths = join(" || ", [for r in local.api_routes : endswith(r.path_pattern, "*") ? "starts_with(http.request.url.path, '${trimsuffix(r.path_pattern, "*")}')" : "http.request.url.path == '${r.path_pattern}'"])
  exempt    = var.api_edge == null ? [] : var.api_edge.rate_limit.exempt_cidrs
  body_condition = var.api_edge == null ? "" : format(
    "to_number(http.request.headers.\"content-length\"[0]) > `%d`", var.api_edge.max_body.bytes
  )
  rate_condition = var.api_edge == null ? "" : join(" && ", concat(
    ["(${local.api_paths})"],
    length(local.exempt) == 0 ? [] : ["!address_in(connection.source.address, [${join(", ", [for c in local.exempt : "'${c}'"])}])"],
  ))

  # Each rule of the load balancer's group, keyed by name so the plan knows
  # them when the API's group exists only after apply.
  rules = merge(
    {
      https-in = { nsg = oci_core_network_security_group.this.id, direction = "INGRESS", protocol = "6", port = 443, peer_type = "CIDR_BLOCK", peer = "0.0.0.0/0", why = "HTTPS from anywhere to ${var.host_name}" }
      http-in  = { nsg = oci_core_network_security_group.this.id, direction = "INGRESS", protocol = "6", port = 80, peer_type = "CIDR_BLOCK", peer = "0.0.0.0/0", why = "HTTP from anywhere, answered with a redirect to HTTPS" }
      mtu-in   = { nsg = oci_core_network_security_group.this.id, direction = "INGRESS", protocol = "1", port = null, peer_type = "CIDR_BLOCK", peer = "0.0.0.0/0", why = "Path MTU discovery" }
    },
    local.api ? {
      api-out = { nsg = oci_core_network_security_group.this.id, direction = "EGRESS", protocol = "6", port = local.api_port, peer_type = "NETWORK_SECURITY_GROUP", peer = local.api_nsg, why = "${var.host_name} to the API's load balancer" }
      api-in  = { nsg = local.api_nsg, direction = "INGRESS", protocol = "6", port = local.api_port, peer_type = "NETWORK_SECURITY_GROUP", peer = oci_core_network_security_group.this.id, why = "The CDN of ${var.host_name} to the API's load balancer" }
    } : {},
  )
}

data "oci_core_subnets" "public" {
  compartment_id = local.compartment
  vcn_id         = local.vcn_id
  filter {
    name   = "display_name"
    values = ["^nexgile-${var.env}-public-"]
    regex  = true
  }
}

data "oci_load_balancer_load_balancers" "api" {
  count          = local.api ? 1 : 0
  compartment_id = local.compartment
  filter {
    name   = "id"
    values = [var.api_load_balancer.id]
  }

  lifecycle {
    precondition {
      condition     = can(regex(local.lb_pattern, var.api_load_balancer.id))
      error_message = "On Oracle Cloud, api_load_balancer is { id = the API's private load balancer OCID } (api-service's load_balancer)."
    }
  }
}

# Refused until #416 decides what reads the bucket on Oracle Cloud (see the
# top of this file). object-storage/oci's origin is Object Storage's own API,
# which the load balancer cannot read, and no other origin is in the contract
# on OCI: between them the two conditions refuse every origin, and the site
# backend set stays empty.
resource "terraform_data" "site_origin" {
  input = var.origin.host

  lifecycle {
    precondition {
      condition     = !endswith(var.origin.host, ".oraclecloud.com")
      error_message = "On Oracle Cloud nothing OCI-native serves ${var.bucket_name} (${var.origin.host}) to the CDN's load balancer: a bucket that is not public answers only signed requests or a pre-authenticated request, whose URL is a secret OpenTofu would keep in its state, and no OCI edge maps paths to files or sets the site's headers by path. #416 decides what reads it (a Function behind API Gateway, web:serve in the cluster, or a pre-authenticated request as an exception)."
    }
    precondition {
      condition     = endswith(var.origin.host, ".oraclecloud.com")
      error_message = "On Oracle Cloud, origin is object-storage's cdn_origins[bucket] (objectstorage.<region>.oraclecloud.com): the load balancer reaches no other host."
    }
  }
}

resource "oci_core_public_ip" "this" {
  compartment_id = local.compartment
  lifetime       = "RESERVED"
  display_name   = local.name
  freeform_tags  = local.freeform

  # OCI attaches it to the load balancer's private address.
  lifecycle {
    ignore_changes = [private_ip_id]
  }
}

resource "oci_core_network_security_group" "this" {
  compartment_id = local.compartment
  vcn_id         = local.vcn_id
  display_name   = local.name
  freeform_tags  = local.freeform
}

resource "oci_core_network_security_group_security_rule" "this" {
  for_each                  = local.rules
  network_security_group_id = each.value.nsg
  direction                 = each.value.direction
  protocol                  = each.value.protocol
  description               = each.value.why
  stateless                 = false
  source_type               = each.value.direction == "INGRESS" ? each.value.peer_type : null
  source                    = each.value.direction == "INGRESS" ? each.value.peer : null
  destination_type          = each.value.direction == "EGRESS" ? each.value.peer_type : null
  destination               = each.value.direction == "EGRESS" ? each.value.peer : null

  dynamic "tcp_options" {
    for_each = each.value.protocol == "6" ? [each.value.port] : []
    content {
      destination_port_range {
        min = tcp_options.value
        max = tcp_options.value
      }
    }
  }

  dynamic "icmp_options" {
    for_each = each.value.protocol == "1" ? [1] : []
    content {
      type = 3
      code = 4
    }
  }
}

resource "oci_load_balancer_load_balancer" "this" {
  compartment_id               = local.compartment
  display_name                 = local.name
  shape                        = "flexible"
  subnet_ids                   = [try(local.subnet.id, "")]
  is_private                   = false
  network_security_group_ids   = [oci_core_network_security_group.this.id]
  is_delete_protection_enabled = var.env == "production"
  freeform_tags                = local.freeform

  reserved_ips {
    id = oci_core_public_ip.this.id
  }

  shape_details {
    minimum_bandwidth_in_mbps = 10
    maximum_bandwidth_in_mbps = 400
  }

  lifecycle {
    precondition {
      condition     = local.vcn_id != "" && local.subnet != null && !try(local.subnet.prohibit_public_ip_on_vnic, true)
      error_message = "The environment's network (nexgile-<env>) and a public subnet of it (nexgile-<env>-public-<zone>, the network module's) are not in the compartment."
    }
    precondition {
      condition     = can(regex(local.cert_pattern, var.certificate_id))
      error_message = "On Oracle Cloud, certificate_id is a certificate of OCI's Certificates service for host_name (ocid1.certificate...), in the load balancer's region. How an environment gets one is open on #416."
    }
    precondition {
      condition     = length(var.path_routes) == 0
      error_message = "On Oracle Cloud the CDN's load balancer reaches a backend by its address in the network, never by URL: path_routes are not supported."
    }
    precondition {
      condition     = var.api_origin_url == null || var.api_load_balancer != null
      error_message = "On Oracle Cloud, api_origin_url needs api_load_balancer (api-service's load_balancer): the CDN's load balancer reaches the API's private load balancer by its address, never by URL."
    }
    precondition {
      condition     = var.api_origin_url == null || var.api_edge != null
      error_message = "On Oracle Cloud, api_origin_url needs api_edge (api-service's edge): only the CDN's load balancer sees the client's address, so its firewall enforces OPS-13's limits."
    }
  }
}

resource "oci_load_balancer_backend_set" "site" {
  load_balancer_id = oci_load_balancer_load_balancer.this.id
  name             = "site"
  policy           = "ROUND_ROBIN"

  health_checker {
    protocol = "TCP"
    port     = 443
  }
}

resource "oci_load_balancer_backend_set" "api" {
  count            = local.api ? 1 : 0
  load_balancer_id = oci_load_balancer_load_balancer.this.id
  name             = "api"
  policy           = "LEAST_CONNECTIONS"

  health_checker {
    protocol = "TCP"
    port     = local.api_port
  }

  # TLS to the API's listener inside the network. Its certificate is
  # origin_host_name's, which this module is not given a CA for (#416), so the
  # load balancer does not verify it; only this group reaches that listener.
  ssl_configuration {
    protocols               = ["TLSv1.2", "TLSv1.3"]
    cipher_suite_name       = "oci-tls-12-13-ssl-cipher-suite-v3"
    verify_peer_certificate = false
  }
}

resource "oci_load_balancer_backend" "api" {
  count            = local.api ? 1 : 0
  load_balancer_id = oci_load_balancer_load_balancer.this.id
  backendset_name  = oci_load_balancer_backend_set.api[0].name
  ip_address       = local.api_ip
  port             = local.api_port

  lifecycle {
    precondition {
      condition     = local.api_lb != null && try(local.api_lb.is_private, false) && local.api_ip != "" && length(local.api_nsgs) == 1
      error_message = "api_load_balancer is not a private load balancer in one network security group in the environment's compartment (api-service's load_balancer)."
    }
  }
}

resource "oci_load_balancer_load_balancer_routing_policy" "this" {
  count                      = length(local.routing_rules) > 0 ? 1 : 0
  load_balancer_id           = oci_load_balancer_load_balancer.this.id
  name                       = "routes"
  condition_language_version = "V1"

  dynamic "rules" {
    for_each = local.routing_rules
    content {
      name      = rules.value.name
      condition = rules.value.condition
      actions {
        name             = "FORWARD_TO_BACKENDSET"
        backend_set_name = rules.value.backend_set
      }
    }
  }

  depends_on = [oci_load_balancer_backend_set.site, oci_load_balancer_backend_set.api]
}

# http:// to https://, the same host, path and query.
resource "oci_load_balancer_rule_set" "redirect_https" {
  load_balancer_id = oci_load_balancer_load_balancer.this.id
  name             = "redirect_https"

  items {
    action        = "REDIRECT"
    response_code = 301
    conditions {
      attribute_name  = "PATH"
      attribute_value = "/"
      operator        = "PREFIX_MATCH"
    }
    redirect_uri {
      protocol = "HTTPS"
      host     = "{host}"
      port     = 443
      path     = "{path}"
      query    = "{query}"
    }
  }
}

resource "oci_load_balancer_rule_set" "removed_headers" {
  count            = length(local.removed_response_headers) > 0 ? 1 : 0
  load_balancer_id = oci_load_balancer_load_balancer.this.id
  name             = "removed_headers"

  dynamic "items" {
    for_each = local.removed_response_headers
    content {
      action = "REMOVE_HTTP_RESPONSE_HEADER"
      header = items.value
    }
  }
}

resource "oci_load_balancer_listener" "https" {
  load_balancer_id         = oci_load_balancer_load_balancer.this.id
  name                     = "https"
  port                     = 443
  protocol                 = "HTTP"
  default_backend_set_name = oci_load_balancer_backend_set.site.name
  routing_policy_name      = try(oci_load_balancer_load_balancer_routing_policy.this[0].name, null)
  rule_set_names           = [for r in oci_load_balancer_rule_set.removed_headers : r.name]

  ssl_configuration {
    certificate_ids         = [var.certificate_id]
    protocols               = local.tls.protocols
    cipher_suite_name       = local.tls.cipher_suite
    server_order_preference = "ENABLED"
    verify_peer_certificate = false
  }

  connection_configuration {
    idle_timeout_in_seconds = local.idle_timeout
  }
}

resource "oci_load_balancer_listener" "http" {
  load_balancer_id         = oci_load_balancer_load_balancer.this.id
  name                     = "http"
  port                     = 80
  protocol                 = "HTTP"
  default_backend_set_name = oci_load_balancer_backend_set.site.name
  rule_set_names           = [oci_load_balancer_rule_set.redirect_https.name]

  connection_configuration {
    idle_timeout_in_seconds = 60
  }
}

# OPS-13's edge from api-service (api_edge). Access control comes before rate
# limiting; the default lets a request on to it.
resource "oci_waf_web_app_firewall_policy" "this" {
  count          = var.api_edge == null ? 0 : 1
  compartment_id = local.compartment
  display_name   = local.name
  freeform_tags  = local.freeform

  actions {
    name = "allow"
    type = "ALLOW"
  }
  actions {
    name = "body-too-large"
    type = "RETURN_HTTP_RESPONSE"
    code = var.api_edge.max_body.status
  }
  actions {
    name = "too-many-requests"
    type = "RETURN_HTTP_RESPONSE"
    code = var.api_edge.rate_limit.status
  }

  request_access_control {
    default_action_name = "allow"
    rules {
      name               = "api-body-limit"
      type               = "ACCESS_CONTROL"
      action_name        = "body-too-large"
      condition_language = "JMESPATH"
      condition          = local.body_condition
    }
  }

  request_rate_limiting {
    rules {
      name               = "api-rate-limit"
      type               = "REQUEST_RATE_LIMITING"
      action_name        = "too-many-requests"
      condition_language = "JMESPATH"
      condition          = local.rate_condition
      configurations {
        period_in_seconds = var.api_edge.rate_limit.window_seconds
        requests_limit    = var.api_edge.rate_limit.requests
      }
    }
  }

  lifecycle {
    precondition {
      condition     = length(local.rate_condition) <= 1024 && length(local.body_condition) <= 1024
      error_message = "A firewall condition holds at most 1,024 characters: api_edge's exempt ranges make the rate limit's longer."
    }
  }
}

resource "oci_waf_web_app_firewall" "this" {
  count                      = var.api_edge == null ? 0 : 1
  compartment_id             = local.compartment
  display_name               = local.name
  backend_type               = "LOAD_BALANCER"
  load_balancer_id           = oci_load_balancer_load_balancer.this.id
  web_app_firewall_policy_id = oci_waf_web_app_firewall_policy.this[0].id
  freeform_tags              = local.freeform
}

resource "oci_logging_log_group" "this" {
  compartment_id = local.compartment
  display_name   = local.name
  description    = "nexgile ${var.env}: the CDN of ${var.host_name} (OPS-02 cdn-static-site)."
  freeform_tags  = local.freeform
}

# Every request (with the firewall rule that refused it, if one did) and every
# error of the load balancer, kept 90 days.
resource "oci_logging_log" "this" {
  for_each           = toset(["access", "error"])
  display_name       = "${local.name}-${each.key}"
  log_group_id       = oci_logging_log_group.this.id
  log_type           = "SERVICE"
  is_enabled         = true
  retention_duration = 90
  freeform_tags      = local.freeform

  configuration {
    compartment_id = local.compartment
    source {
      category    = each.key
      resource    = oci_load_balancer_load_balancer.this.id
      service     = "loadbalancer"
      source_type = "OCISERVICE"
    }
  }
}

locals {
  outputs = {
    api_cdn_origin_id = null
    cdn_host_name     = oci_core_public_ip.this.ip_address
    dns_records       = [{ type = "A", values = [oci_core_public_ip.this.ip_address] }]
  }
}
