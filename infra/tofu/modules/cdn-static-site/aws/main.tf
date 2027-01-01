# AWS implementation of the cdn-static-site module (OPS-02 M2): a CloudFront
# distribution in front of the web-static or web-frames bucket, read through an
# origin access control (object-storage/aws lets the account's distributions
# read those two buckets, and kms/aws lets CloudFront decrypt with the data
# key). Routed paths go to their origins uncached. The bucket's paths go through
# two CloudFront Functions: one answers them the way web:serve does (shell
# routes, refused build files), the other adds the build's _headers.json the way
# security-headers.ts reads it.

resource "aws_cloudfront_origin_access_control" "this" {
  name                              = "nexgile-${var.env}-${var.bucket}"
  description                       = "nexgile ${var.env}: CloudFront reads ${var.bucket}"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

locals {
  headers_json = file(var.headers_file)
  # The viewer-response function, with the table as the build wrote it but for
  # the line breaks and indents between its tokens (a JSON string holds no line
  # break, and the order, which the function applies, is kept): the frames'
  # table of 91 patterns would not fit CloudFront's 10 KB otherwise.
  headers_code = templatefile("${path.module}/headers.js.tftpl", {
    table   = replace(local.headers_json, "/\r?\n[ \t]*/", "")
    removed = jsonencode(local.removed_response_headers)
  })
  # The build writes a map of path patterns to maps of header names to values.
  headers_valid = can(jsondecode(local.headers_json)) && try(alltrue([
    for pattern, headers in jsondecode(local.headers_json) : startswith(pattern, "/") && alltrue([for name, value in headers : can(regex("^[A-Za-z0-9-]+$", name)) && can(tostring(value))])
  ]), false)

  # One origin per distinct URL: https://host[:port][/path].
  route_origin_urls = distinct([for r in local.routes : r.origin_url])
  route_origins = { for i, url in local.route_origin_urls : url => {
    id   = "route-${i}"
    host = regex("^https://([^/:]+)", url)[0]
    port = try(tonumber(regex("^https://[^/:]+:([0-9]+)", url)[0]), 443)
    path = trimsuffix(try(regex("^https://[^/]+(/.*)$", url)[0], ""), "/")
    # The API's internal load balancer, reached through a VPC origin.
    vpc = var.api_load_balancer != null && url == var.api_origin_url
  } }

  # The paths a route leaves to the bucket (/.well-known/security.txt) come
  # first, since CloudFront takes the first behavior whose pattern matches.
  route_exceptions = distinct(flatten([for r in local.routes : r.except]))

  # Edge cache lifetime of each cache rule, from its Cache-Control: max-age, or
  # none for no-cache. The default behavior (the fallback document, and files
  # no rule names) is never kept, so a deploy is seen at once.
  rule_ttls = { for r in local.cache_rules : r.path_pattern => try(tonumber(regex("max-age=([0-9]+)", r.cache_control)[0]), 0) }
  ttls      = toset(concat(["0"], [for t in values(local.rule_ttls) : tostring(t)]))

  # The CDN headers a WebSocket upgrade needs on top of the route's own.
  websocket_headers = ["Sec-WebSocket-Key", "Sec-WebSocket-Version", "Sec-WebSocket-Protocol", "Sec-WebSocket-Extensions"]

  minimum_protocol_version = var.minimum_tls_version == "1.3" ? "TLSv1.3_2025" : "TLSv1.2_2021"

  # OPS-13 step 5 on CloudFront's web ACL, the only place that sees the
  # client's address: the API's paths as WAF matches them.
  api_path_matches = [for r in local.api_routes : {
    search   = trimsuffix(r.path_pattern, "*")
    position = endswith(r.path_pattern, "*") ? "STARTS_WITH" : "EXACTLY"
  }]
  # WAF reads at most the first 64 KB of a body, so the body limit is a
  # Content-Length above max_body.bytes: a regular expression matching exactly
  # the whole numbers greater than the limit (leading zeros allowed). A body
  # sent without Content-Length is left to platform-api's own limit.
  body_limit        = var.api_edge == null ? "0" : format("%d", var.api_edge.max_body.bytes)
  body_limit_digits = [for c in split("", local.body_limit) : tonumber(c)]
  body_limit_length = length(local.body_limit)
  body_limit_pattern = "^0*(${join("|", concat(
    ["[1-9][0-9]{${local.body_limit_length},}"],
    [for i, d in local.body_limit_digits : "${substr(local.body_limit, 0, i)}[${d + 1}-9]${local.body_limit_length - i - 1 > 0 ? "[0-9]{${local.body_limit_length - i - 1}}" : ""}" if d < 9],
  ))})$"
  # Staging's load-test and penetration-test ranges, one IP set per family.
  exempt_cidrs = var.api_edge == null ? {} : { for family, cidrs in {
    IPV4 = [for c in var.api_edge.rate_limit.exempt_cidrs : c if !strcontains(c, ":")]
    IPV6 = [for c in var.api_edge.rate_limit.exempt_cidrs : c if strcontains(c, ":")]
  } : family => cidrs if length(cidrs) > 0 }
}

# The API's internal load balancer (api-service/aws): CloudFront reaches it
# through an elastic network interface in its VPC, so it has no address on the
# internet and needs no shared secret header.
resource "aws_cloudfront_vpc_origin" "api" {
  count = var.api_load_balancer == null ? 0 : 1
  vpc_origin_endpoint_config {
    name                   = "nexgile-${var.env}-${var.bucket}-api"
    arn                    = var.api_load_balancer.id
    http_port              = 80
    https_port             = local.route_origins[var.api_origin_url].port
    origin_protocol_policy = "https-only"
    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
  tags = local.tags

  lifecycle {
    precondition {
      condition     = can(regex("^arn:aws[a-z-]*:elasticloadbalancing:[a-z0-9-]+:[0-9]{12}:loadbalancer/app/", var.api_load_balancer.id))
      error_message = "On AWS, api_load_balancer is { id = the API's Application Load Balancer ARN } (api-service's load_balancer)."
    }
  }
}

resource "aws_wafv2_ip_set" "exempt" {
  for_each           = local.exempt_cidrs
  region             = "us-east-1"
  name               = "nexgile-${var.env}-${var.bucket}-edge-exempt-${lower(each.key)}"
  description        = "nexgile ${var.env}: load-test and penetration-test ranges past the API's per-IP limit (OPS-08, OPS-15)"
  scope              = "CLOUDFRONT"
  ip_address_version = each.key
  addresses          = each.value
  tags               = local.tags
}

resource "aws_cloudfront_cache_policy" "files" {
  for_each    = local.ttls
  name        = "nexgile-${var.env}-${var.bucket}-ttl-${each.key}"
  comment     = "nexgile ${var.env}: ${var.bucket} files kept ${each.key} seconds"
  min_ttl     = 0
  default_ttl = tonumber(each.key)
  max_ttl     = tonumber(each.key)

  parameters_in_cache_key_and_forwarded_to_origin {
    # A policy that keeps nothing (ttl 0) disables caching, and CloudFront refuses
    # Accept-Encoding in its key then (its own CachingDisabled policy has both off).
    enable_accept_encoding_brotli = tonumber(each.key) > 0
    enable_accept_encoding_gzip   = tonumber(each.key) > 0
    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

# Routed paths are never cached. CloudFront forwards Authorization on GET only
# when it is part of the cache key, and a key needs a lifetime above zero, so
# the key holds Authorization, every cookie and the query string, and nothing
# is kept: default and minimum lifetimes are 0, and the most a response may ask
# for is one second.
resource "aws_cloudfront_cache_policy" "routes" {
  name        = "nexgile-${var.env}-${var.bucket}-routes"
  comment     = "nexgile ${var.env}: routed paths, never kept"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 1

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = false
    enable_accept_encoding_gzip   = false
    cookies_config {
      cookie_behavior = "all"
    }
    headers_config {
      header_behavior = "whitelist"
      headers {
        items = ["Authorization"]
      }
    }
    query_strings_config {
      query_string_behavior = "all"
    }
  }
}

resource "aws_cloudfront_origin_request_policy" "routes" {
  for_each = { for i, r in local.routes : tostring(i) => r }
  name     = "nexgile-${var.env}-${var.bucket}-route-${each.key}"
  comment  = "nexgile ${var.env}: headers ${each.value.path_pattern} passes to its origin"

  cookies_config {
    cookie_behavior = "none"
  }
  headers_config {
    header_behavior = "whitelist"
    headers {
      # Cookie and Authorization travel through the cache key, which CloudFront
      # forwards as well.
      items = sort(distinct(concat(
        [for h in each.value.forward_headers : h if !contains(["cookie", "authorization"], lower(h))],
        each.value.websocket ? local.websocket_headers : [],
      )))
    }
  }
  query_strings_config {
    query_string_behavior = "none"
  }

  lifecycle {
    precondition {
      condition = length(distinct(concat(
        [for h in each.value.forward_headers : h if !contains(["cookie", "authorization"], lower(h))],
        each.value.websocket ? local.websocket_headers : [],
      ))) <= 10
      error_message = "CloudFront passes at most 10 headers in one origin request policy (Cookie and Authorization apart): ${each.value.path_pattern} names more${each.value.websocket ? ", and a WebSocket upgrade takes 4 of the 10" : ""}."
    }
  }
}

# A webhook path's own headers (the contract's webhook_routes): the signature
# and the delivery's name and id, and nothing a browser sends. Cookie and
# Authorization still travel in the cache key above; a Git host sends neither.
resource "aws_cloudfront_origin_request_policy" "webhooks" {
  for_each = { for i, r in local.webhook_routes : tostring(i) => r }
  name     = "nexgile-${var.env}-${var.bucket}-webhook-${each.key}"
  comment  = "nexgile ${var.env}: headers ${each.value.path_pattern} passes to its origin"

  cookies_config {
    cookie_behavior = "none"
  }
  headers_config {
    header_behavior = "whitelist"
    headers {
      items = sort(distinct(each.value.forward_headers))
    }
  }
  query_strings_config {
    query_string_behavior = "none"
  }

  lifecycle {
    precondition {
      condition     = length(distinct(each.value.forward_headers)) <= 10
      error_message = "CloudFront passes at most 10 headers in one origin request policy: ${each.value.path_pattern} names more."
    }
  }
}

resource "aws_cloudfront_function" "headers" {
  name    = "nexgile-${var.env}-${var.bucket}-headers"
  comment = "nexgile ${var.env}: the build's _headers.json on ${var.bucket}"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = local.headers_code

  lifecycle {
    precondition {
      condition     = local.headers_valid
      error_message = "headers_file must hold a JSON map of path patterns starting with / to maps of header names to string values, as the web build writes it."
    }
    precondition {
      # CloudFront takes function code of at most 10 KB.
      condition     = length(local.headers_code) <= 10240
      error_message = "The headers of headers_file make the CloudFront Function longer than CloudFront's 10 KB."
    }
  }
}

resource "aws_cloudfront_function" "request" {
  name    = "nexgile-${var.env}-${var.bucket}-request"
  comment = "nexgile ${var.env}: what ${var.bucket} serves, as web:serve does"
  runtime = "cloudfront-js-2.0"
  publish = true
  code = templatefile("${path.module}/request.js.tftpl", {
    root     = jsonencode("/${local.default_document}")
    fallback = jsonencode(local.fallback_document == null ? null : "/${local.fallback_document}")
  })
}

# AWS WAF in front of the distribution (CloudFront's web ACLs live in
# us-east-1): AWS's managed lists of known bad addresses and request patterns,
# which seldom block real traffic. The common rule set is left out: it refuses
# bodies over 8 KB, and uploads go through /api/*. Then OPS-13's edge from
# api-service (api_edge): the body limit, the exempt ranges, which skip only
# the per-IP limit after it, and the per-IP limit on the API's paths.
resource "aws_wafv2_web_acl" "this" {
  region      = "us-east-1"
  name        = "nexgile-${var.env}-${var.bucket}"
  description = "nexgile ${var.env}: ${var.host_name}"
  scope       = "CLOUDFRONT"
  tags        = local.tags

  default_action {
    allow {}
  }

  dynamic "rule" {
    for_each = { AWSManagedRulesAmazonIpReputationList = 10, AWSManagedRulesKnownBadInputsRuleSet = 20 }
    content {
      name     = rule.key
      priority = rule.value
      override_action {
        none {}
      }
      statement {
        managed_rule_group_statement {
          vendor_name = "AWS"
          name        = rule.key
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "nexgile-${var.env}-${var.bucket}-${rule.key}"
        sampled_requests_enabled   = true
      }
    }
  }

  dynamic "rule" {
    for_each = var.api_edge == null ? {} : { api-body-limit = var.api_edge.max_body }
    content {
      name     = rule.key
      priority = 30
      action {
        block {
          custom_response {
            response_code = rule.value.status
          }
        }
      }
      statement {
        regex_match_statement {
          regex_string = local.body_limit_pattern
          field_to_match {
            single_header {
              name = "content-length"
            }
          }
          text_transformation {
            priority = 0
            type     = "NONE"
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "nexgile-${var.env}-${var.bucket}-${rule.key}"
        sampled_requests_enabled   = true
      }
    }
  }

  dynamic "rule" {
    for_each = length(local.exempt_cidrs) == 0 ? {} : { api-edge-exempt = { for family, set in aws_wafv2_ip_set.exempt : family => set.arn } }
    content {
      name     = rule.key
      priority = 35
      action {
        allow {}
      }
      statement {
        dynamic "ip_set_reference_statement" {
          for_each = length(rule.value) == 1 ? rule.value : {}
          content {
            arn = ip_set_reference_statement.value
          }
        }
        dynamic "or_statement" {
          for_each = length(rule.value) > 1 ? [rule.value] : []
          content {
            dynamic "statement" {
              for_each = or_statement.value
              content {
                ip_set_reference_statement {
                  arn = statement.value
                }
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "nexgile-${var.env}-${var.bucket}-${rule.key}"
        sampled_requests_enabled   = true
      }
    }
  }

  dynamic "rule" {
    for_each = var.api_edge == null ? {} : { api-rate-limit = var.api_edge.rate_limit }
    content {
      name     = rule.key
      priority = 40
      action {
        block {
          custom_response {
            response_code = rule.value.status
          }
        }
      }
      statement {
        rate_based_statement {
          limit                 = rule.value.requests
          evaluation_window_sec = rule.value.window_seconds
          aggregate_key_type    = "IP"
          scope_down_statement {
            or_statement {
              dynamic "statement" {
                for_each = local.api_path_matches
                content {
                  byte_match_statement {
                    search_string         = statement.value.search
                    positional_constraint = statement.value.position
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "NONE"
                    }
                  }
                }
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "nexgile-${var.env}-${var.bucket}-${rule.key}"
        sampled_requests_enabled   = true
      }
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "nexgile-${var.env}-${var.bucket}"
    sampled_requests_enabled   = true
  }
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  comment             = "nexgile ${var.env}: ${var.host_name}"
  aliases             = [var.host_name]
  default_root_object = local.default_document
  http_version        = "http2and3"
  is_ipv6_enabled     = true
  price_class         = (var.env == "production" || startswith(var.env, "cust")) ? "PriceClass_All" : "PriceClass_100"
  web_acl_id          = aws_wafv2_web_acl.this.arn
  tags                = merge(local.tags, { Name = var.host_name })

  origin {
    origin_id                = "bucket"
    domain_name              = var.origin.host
    origin_access_control_id = aws_cloudfront_origin_access_control.this.id
  }

  dynamic "origin" {
    for_each = local.route_origins
    content {
      origin_id   = origin.value.id
      domain_name = origin.value.host
      origin_path = origin.value.path
      dynamic "custom_origin_config" {
        for_each = origin.value.vpc ? [] : [origin.value]
        content {
          http_port                = 80
          https_port               = custom_origin_config.value.port
          origin_protocol_policy   = "https-only"
          origin_ssl_protocols     = ["TLSv1.2"]
          origin_read_timeout      = 60
          origin_keepalive_timeout = 60
        }
      }
      dynamic "vpc_origin_config" {
        for_each = origin.value.vpc ? [aws_cloudfront_vpc_origin.api[0].id] : []
        content {
          vpc_origin_id            = vpc_origin_config.value
          origin_read_timeout      = 60
          origin_keepalive_timeout = 60
        }
      }
    }
  }

  # Paths a route leaves to the bucket, before the routes.
  dynamic "ordered_cache_behavior" {
    for_each = local.route_exceptions
    content {
      path_pattern           = ordered_cache_behavior.value
      target_origin_id       = "bucket"
      viewer_protocol_policy = "redirect-to-https"
      allowed_methods        = ["GET", "HEAD"]
      cached_methods         = ["GET", "HEAD"]
      compress               = true
      cache_policy_id        = aws_cloudfront_cache_policy.files["0"].id
      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.request.arn
      }
      function_association {
        event_type   = "viewer-response"
        function_arn = aws_cloudfront_function.headers.arn
      }
    }
  }

  # A webhook path ahead of /api/*, which matches it too: CloudFront takes the
  # first behavior that matches, and this one passes the host's own headers.
  dynamic "ordered_cache_behavior" {
    for_each = { for i, r in local.webhook_routes : tostring(i) => r }
    content {
      path_pattern             = ordered_cache_behavior.value.path_pattern
      target_origin_id         = local.route_origins[ordered_cache_behavior.value.origin_url].id
      viewer_protocol_policy   = "redirect-to-https"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      compress                 = false
      cache_policy_id          = aws_cloudfront_cache_policy.routes.id
      origin_request_policy_id = aws_cloudfront_origin_request_policy.webhooks[ordered_cache_behavior.key].id
    }
  }

  dynamic "ordered_cache_behavior" {
    for_each = { for i, r in local.routes : tostring(i) => r }
    content {
      path_pattern             = ordered_cache_behavior.value.path_pattern
      target_origin_id         = local.route_origins[ordered_cache_behavior.value.origin_url].id
      viewer_protocol_policy   = "redirect-to-https"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      compress                 = false
      cache_policy_id          = aws_cloudfront_cache_policy.routes.id
      origin_request_policy_id = aws_cloudfront_origin_request_policy.routes[ordered_cache_behavior.key].id
    }
  }

  dynamic "ordered_cache_behavior" {
    for_each = local.rule_ttls
    content {
      path_pattern           = ordered_cache_behavior.key
      target_origin_id       = "bucket"
      viewer_protocol_policy = "redirect-to-https"
      allowed_methods        = ["GET", "HEAD"]
      cached_methods         = ["GET", "HEAD"]
      compress               = true
      cache_policy_id        = aws_cloudfront_cache_policy.files[tostring(ordered_cache_behavior.value)].id
      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.request.arn
      }
      function_association {
        event_type   = "viewer-response"
        function_arn = aws_cloudfront_function.headers.arn
      }
    }
  }

  default_cache_behavior {
    target_origin_id       = "bucket"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = aws_cloudfront_cache_policy.files["0"].id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.request.arn
    }
    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.headers.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = var.certificate_id
    ssl_support_method       = "sni-only"
    minimum_protocol_version = local.minimum_protocol_version
  }

  lifecycle {
    precondition {
      condition     = can(regex("^arn:aws:acm:us-east-1:[0-9]{12}:certificate/", var.certificate_id))
      error_message = "certificate_id must be an ACM certificate in us-east-1, the only region CloudFront takes certificates from: list host_name in dns-tls's cdn_certificate_names."
    }
  }
}

locals {
  outputs = {
    api_cdn_origin_id = one(aws_cloudfront_vpc_origin.api[*].id)
    cdn_host_name     = aws_cloudfront_distribution.this.domain_name
    dns_records       = [{ type = "CNAME", values = [aws_cloudfront_distribution.this.domain_name] }]
  }
}
