# Tests of the AWS cdn-static-site folder (OPS-02 M2) on a mocked provider: no
# account. The _headers.json fixtures come from the web build's own builders
# (apps/web/build/security-headers.ts and apps/web/frames/headers.ts).

mock_provider "aws" {
  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      domain_name = "d111111abcdef8.cloudfront.net"
    }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-1:111111111111:global/webacl/nexgile-staging-web-static/00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "aws_cloudfront_vpc_origin" {
    defaults = {
      id = "vo_0123456789abcdefghijkl"
    }
  }
  mock_resource "aws_wafv2_ip_set" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-1:111111111111:global/ipset/nexgile-staging-web-static-edge-exempt/00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = {
      arn = "arn:aws:cloudfront::111111111111:function/nexgile-staging-web-static-headers"
    }
  }
}

variables {
  env            = "staging"
  bucket         = "web-static"
  bucket_name    = "nexgile-staging-web-static"
  origin         = { host = "nexgile-staging-web-static.s3.us-east-2.amazonaws.com" }
  host_name      = "app.staging.example.com"
  certificate_id = "arn:aws:acm:us-east-1:111111111111:certificate/11111111-1111-1111-1111-111111111111"
  headers_file   = "tests/fixtures/web/_headers.json"
  api_origin_url = "https://api-origin.staging.example.com"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_bucket_is_read_through_an_origin_access_control_over_https" {
  command = plan

  assert {
    condition     = aws_cloudfront_origin_access_control.this.signing_behavior == "always" && aws_cloudfront_origin_access_control.this.signing_protocol == "sigv4" && aws_cloudfront_origin_access_control.this.origin_access_control_origin_type == "s3"
    error_message = "CloudFront signs every request to the bucket (origin access control), so the bucket stays private."
  }
  assert {
    condition     = one([for o in aws_cloudfront_distribution.this.origin : o.domain_name if o.origin_id == "bucket"]) == "nexgile-staging-web-static.s3.us-east-2.amazonaws.com"
    error_message = "The bucket origin is origin.host, the bucket's regional endpoint from object-storage, so nothing is read at plan."
  }
  assert {
    condition     = aws_cloudfront_distribution.this.aliases == toset(["app.staging.example.com"]) && aws_cloudfront_distribution.this.default_root_object == "index.html"
    error_message = "The distribution answers on host_name and serves index.html at /."
  }
  assert {
    condition     = one(aws_cloudfront_distribution.this.viewer_certificate).ssl_support_method == "sni-only" && one(aws_cloudfront_distribution.this.viewer_certificate).minimum_protocol_version == "TLSv1.2_2021"
    error_message = "HTTPS with the given certificate, TLS 1.2 or later."
  }
  assert {
    condition     = one(aws_cloudfront_distribution.this.default_cache_behavior).viewer_protocol_policy == "redirect-to-https" && alltrue([for b in aws_cloudfront_distribution.this.ordered_cache_behavior : b.viewer_protocol_policy == "redirect-to-https"])
    error_message = "http:// is redirected to https:// on every path."
  }
}

run "aws_waf_guards_the_distribution" {
  command = apply

  assert {
    condition     = aws_cloudfront_distribution.this.web_acl_id == aws_wafv2_web_acl.this.arn && aws_wafv2_web_acl.this.scope == "CLOUDFRONT" && aws_wafv2_web_acl.this.region == "us-east-1"
    error_message = "A CloudFront web ACL, in us-east-1, guards the distribution."
  }
  assert {
    condition     = toset([for r in aws_wafv2_web_acl.this.rule : r.name]) == toset(["AWSManagedRulesAmazonIpReputationList", "AWSManagedRulesKnownBadInputsRuleSet"])
    error_message = "AWS's lists of bad addresses and bad inputs, without the common rule set's 8 KB body limit."
  }
}

run "routes_go_to_their_origin_uncached_with_the_contract_headers" {
  command = plan

  assert {
    condition     = [for b in aws_cloudfront_distribution.this.ordered_cache_behavior : b.path_pattern] == ["/.well-known/security.txt", "/api/v1/webhooks/github", "/api/v1/webhooks/gitlab/*", "/api/*", "/mcp", "/.well-known/*", "/assets/*", "/index.html"]
    error_message = "security.txt stays on the bucket ahead of /.well-known/*, then the webhook paths ahead of /api/* (the first match wins), then the API routes, then the cache rules."
  }
  assert {
    condition     = alltrue([for b in slice(aws_cloudfront_distribution.this.ordered_cache_behavior, 1, 6) : b.target_origin_id == "route-0" && length(b.allowed_methods) == 7 && b.cache_policy_id == aws_cloudfront_cache_policy.routes.id])
    error_message = "The webhook paths, /api/*, /mcp and /.well-known/* go to the API origin with every method, never kept."
  }
  assert {
    condition     = toset(one(one(aws_cloudfront_origin_request_policy.webhooks["0"].headers_config).headers).items) == toset(["X-Hub-Signature-256", "X-GitHub-Event", "X-GitHub-Delivery"])
    error_message = "GitHub's webhook path passes the signature, the event's name and the delivery's id: without them platform-api refuses every delivery (401, signature missing)."
  }
  assert {
    condition     = toset(one(one(aws_cloudfront_origin_request_policy.webhooks["1"].headers_config).headers).items) == toset(["Webhook-Id", "Webhook-Timestamp", "Webhook-Signature", "X-Gitlab-Token", "X-Gitlab-Event", "X-Gitlab-Event-UUID", "Idempotency-Key"])
    error_message = "GitLab's webhook path passes its signing headers, the older secret token, the event's name and the delivery's ids."
  }
  assert {
    condition     = alltrue([for p in aws_cloudfront_origin_request_policy.webhooks : one(p.cookies_config).cookie_behavior == "none" && !contains(one(one(p.headers_config).headers).items, "X-CSRF-Token") && length(one(one(p.headers_config).headers).items) <= 10])
    error_message = "A webhook path passes its host's own headers, at most CloudFront's 10, and nothing of a browser's."
  }
  assert {
    condition     = one([for o in aws_cloudfront_distribution.this.origin : one(o.custom_origin_config).origin_protocol_policy if o.origin_id == "route-0"]) == "https-only" && one([for o in aws_cloudfront_distribution.this.origin : o.domain_name if o.origin_id == "route-0"]) == "api-origin.staging.example.com"
    error_message = "The API origin is api_origin_url's host, reached over HTTPS only."
  }
  assert {
    condition     = aws_cloudfront_cache_policy.routes.default_ttl == 0 && aws_cloudfront_cache_policy.routes.min_ttl == 0 && aws_cloudfront_cache_policy.routes.max_ttl <= 1
    error_message = "Routed paths are not kept."
  }
  assert {
    condition     = toset(one(one(one(aws_cloudfront_cache_policy.routes.parameters_in_cache_key_and_forwarded_to_origin).headers_config).headers).items) == toset(["Authorization"]) && one(one(aws_cloudfront_cache_policy.routes.parameters_in_cache_key_and_forwarded_to_origin).cookies_config).cookie_behavior == "all"
    error_message = "Authorization and every cookie reach the API unchanged."
  }
  assert {
    condition     = toset(one(one(aws_cloudfront_origin_request_policy.routes["0"].headers_config).headers).items) == toset(["Origin", "Idempotency-Key", "X-CSRF-Token", "Sec-Fetch-Site", "Last-Event-ID", "User-Agent", "Sec-WebSocket-Key", "Sec-WebSocket-Version", "Sec-WebSocket-Protocol", "Sec-WebSocket-Extensions"])
    error_message = "/api/* passes the contract's headers (X-CSRF-Token among them) and a WebSocket upgrade's, 10 in all: CloudFront's limit for one policy."
  }
  assert {
    condition     = !contains(one(one(aws_cloudfront_origin_request_policy.routes["1"].headers_config).headers).items, "Sec-WebSocket-Key")
    error_message = "Only a WebSocket route passes the upgrade headers."
  }
}

run "the_api_load_balancer_is_reached_inside_the_vpc" {
  command = plan
  variables {
    api_load_balancer = { id = "arn:aws:elasticloadbalancing:us-east-2:111111111111:loadbalancer/app/nexgile-staging-platform-api/0123456789abcdef" }
  }

  assert {
    condition     = one(aws_cloudfront_vpc_origin.api[0].vpc_origin_endpoint_config).arn == var.api_load_balancer.id && one(aws_cloudfront_vpc_origin.api[0].vpc_origin_endpoint_config).origin_protocol_policy == "https-only" && one(aws_cloudfront_vpc_origin.api[0].vpc_origin_endpoint_config).https_port == 443
    error_message = "A VPC origin reaches the API's internal load balancer over HTTPS."
  }
  assert {
    condition     = one([for o in aws_cloudfront_distribution.this.origin : length(o.custom_origin_config) if o.origin_id == "route-0"]) == 0 && one([for o in aws_cloudfront_distribution.this.origin : length(o.vpc_origin_config) if o.origin_id == "route-0"]) == 1
    error_message = "The API origin goes through the VPC origin, not over the internet."
  }
  assert {
    condition     = one([for o in aws_cloudfront_distribution.this.origin : o.domain_name if o.origin_id == "route-0"]) == "api-origin.staging.example.com"
    error_message = "CloudFront checks the load balancer's certificate against the origin host."
  }
}

# CTL-16: the previews have a distribution of their own in front of the same API.
run "a_second_site_shares_the_way_to_the_api" {
  command = apply
  variables {
    api_load_balancer = { id = "arn:aws:elasticloadbalancing:us-east-2:111111111111:loadbalancer/app/nexgile-staging-platform-api/0123456789abcdef" }
  }
  assert {
    condition     = output.api_cdn_origin_id == aws_cloudfront_vpc_origin.api[0].id
    error_message = "A load balancer has one VPC origin, which every distribution in front of it uses."
  }
}

run "a_route_with_more_headers_than_cloudfront_takes_is_refused" {
  command = plan
  variables {
    # 7 headers besides Cookie and Authorization, and a WebSocket upgrade's 4: 11.
    path_routes = [{ path_pattern = "/extra/*", origin_url = "https://x.stub.invalid", websocket = true, forward_headers = ["Cookie", "Authorization", "Origin", "Idempotency-Key", "X-CSRF-Token", "Sec-Fetch-Site", "Last-Event-ID", "User-Agent", "Accept-Language"] }]
  }
  expect_failures = [aws_cloudfront_origin_request_policy.routes]
}

run "an_api_load_balancer_that_is_not_an_alb_is_refused" {
  command = plan
  variables {
    api_load_balancer = { id = "nexgile-staging-platform-api" }
  }
  expect_failures = [aws_cloudfront_vpc_origin.api]
}

run "ops_13_edge_on_cloudfront_waf" {
  command = apply
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24", "2001:db8:1::/64"] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition     = [for r in sort([for r in aws_wafv2_web_acl.this.rule : format("%03d %s", r.priority, r.name)]) : r] == ["010 AWSManagedRulesAmazonIpReputationList", "020 AWSManagedRulesKnownBadInputsRuleSet", "030 api-body-limit", "035 api-edge-exempt", "040 api-rate-limit"]
    error_message = "The managed lists, then the body limit, then the exempt ranges (which skip only the rate limit), then the per-IP limit."
  }
  assert {
    condition     = one([for r in aws_wafv2_web_acl.this.rule : one(one(r.statement).rate_based_statement).limit if r.name == "api-rate-limit"]) == 1200 && one([for r in aws_wafv2_web_acl.this.rule : one(one(r.statement).rate_based_statement).evaluation_window_sec if r.name == "api-rate-limit"]) == 60 && one([for r in aws_wafv2_web_acl.this.rule : one(one(r.statement).rate_based_statement).aggregate_key_type if r.name == "api-rate-limit"]) == "IP"
    error_message = "1,200 requests a minute per client address."
  }
  assert {
    condition     = one([for r in aws_wafv2_web_acl.this.rule : one(one(one(r.action).block).custom_response).response_code if r.name == "api-rate-limit"]) == 429 && one([for r in aws_wafv2_web_acl.this.rule : one(one(one(r.action).block).custom_response).response_code if r.name == "api-body-limit"]) == 413
    error_message = "Too many requests answer 429, too large a body 413."
  }
  assert {
    condition     = toset([for s in one(one(one(one(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-rate-limit"]).statement).rate_based_statement).scope_down_statement).or_statement).statement : "${one(s.byte_match_statement).positional_constraint} ${one(s.byte_match_statement).search_string}"]) == toset(["STARTS_WITH /api/", "EXACTLY /mcp", "STARTS_WITH /.well-known/"])
    error_message = "The per-IP limit counts the API's paths, not the site's files."
  }
  assert {
    condition = alltrue([for v, over in { "52428801" = true, "52428800" = false, "52428799" = false, "100000000" = true, "052428801" = true, "60000000" = true, "1" = false } :
    can(regex(one(one(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-body-limit"]).statement).regex_match_statement).regex_string, v)) == over])
    error_message = "The body limit matches exactly a Content-Length above 50 MB."
  }
  assert {
    condition     = one(one(one(one(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-body-limit"]).statement).regex_match_statement).field_to_match).single_header).name == "content-length"
    error_message = "The body limit reads Content-Length."
  }
  assert {
    condition     = aws_wafv2_ip_set.exempt["IPV4"].addresses == toset(["198.51.100.0/24"]) && aws_wafv2_ip_set.exempt["IPV6"].addresses == toset(["2001:db8:1::/64"]) && length(one(one(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-edge-exempt"]).statement).or_statement).statement) == 2
    error_message = "One IP set per family, and either lets the generators past the rate limit."
  }
  assert {
    condition     = length(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-edge-exempt"]).action[0].allow) == 1
    error_message = "The exempt ranges are allowed after the body limit, so only the rate limit is skipped."
  }
}

run "one_exempt_family_needs_no_or" {
  command = apply
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 600, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24"] }
      max_body   = { bytes = 10485760, status = 413 }
    }
  }

  assert {
    condition     = length(one(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-edge-exempt"]).statement).ip_set_reference_statement) == 1 && keys(aws_wafv2_ip_set.exempt) == ["IPV4"]
    error_message = "One range family is a single IP set reference."
  }
  assert {
    condition     = can(regex(one(one(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-body-limit"]).statement).regex_match_statement).regex_string, "10485761")) && !can(regex(one(one(one([for r in aws_wafv2_web_acl.this.rule : r if r.name == "api-body-limit"]).statement).regex_match_statement).regex_string, "10485760"))
    error_message = "A stricter body limit moves the pattern with it."
  }
}

run "production_exempts_nobody" {
  command = apply
  variables {
    env = "production"
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition     = length(aws_wafv2_ip_set.exempt) == 0 && !contains([for r in aws_wafv2_web_acl.this.rule : r.name], "api-edge-exempt")
    error_message = "Without exempt ranges there is no IP set and no allow rule."
  }
}

run "a_customer_is_served_from_every_edge_as_production_is" {
  command = plan
  variables {
    env = "custshop1"
  }

  assert {
    condition     = aws_cloudfront_distribution.this.price_class == "PriceClass_All"
    error_message = "People of an installation may sit anywhere; only staging stays with the cheapest places."
  }
}

run "an_edge_without_the_api_is_refused" {
  command = plan
  variables {
    api_origin_url = null
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }
  expect_failures = [var.api_edge]
}

run "an_edge_looser_than_ops_13_is_refused" {
  command = plan
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 5000, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }
  expect_failures = [var.api_edge]
}

run "files_are_kept_as_their_cache_rules_say" {
  command = plan

  assert {
    condition     = aws_cloudfront_cache_policy.files["31536000"].default_ttl == 31536000 && aws_cloudfront_cache_policy.files["0"].default_ttl == 0 && aws_cloudfront_cache_policy.files["0"].max_ttl == 0
    error_message = "Hashed assets are kept a year; the document is not kept."
  }
  assert {
    condition     = toset(keys(aws_cloudfront_cache_policy.files)) == toset(["0", "31536000"])
    error_message = "One cache policy per lifetime the cache rules name, and one that keeps nothing."
  }
  assert {
    condition = (
      !one(aws_cloudfront_cache_policy.files["0"].parameters_in_cache_key_and_forwarded_to_origin).enable_accept_encoding_gzip
      && !one(aws_cloudfront_cache_policy.files["0"].parameters_in_cache_key_and_forwarded_to_origin).enable_accept_encoding_brotli
      && one(aws_cloudfront_cache_policy.files["31536000"].parameters_in_cache_key_and_forwarded_to_origin).enable_accept_encoding_gzip
      && one(aws_cloudfront_cache_policy.files["31536000"].parameters_in_cache_key_and_forwarded_to_origin).enable_accept_encoding_brotli
    )
    error_message = "The policy that keeps nothing has no Accept-Encoding in its key (CloudFront refuses it when caching is off); the others keep compressed copies."
  }
  assert {
    condition     = strcontains(aws_cloudfront_function.request.code, "var FALLBACK = \"/index.html\";") && strcontains(aws_cloudfront_function.request.code, "var ROOT = \"/index.html\";")
    error_message = "On web-static, / and shell routes get index.html."
  }
  assert {
    condition     = alltrue([for b in concat(aws_cloudfront_distribution.this.default_cache_behavior, [for o in aws_cloudfront_distribution.this.ordered_cache_behavior : o if o.target_origin_id == "bucket"]) : toset([for a in b.function_association : a.event_type]) == toset(["viewer-request", "viewer-response"])])
    error_message = "Every path served from the bucket goes through both functions: what is served, then the build's headers."
  }
  assert {
    condition     = alltrue([for o in aws_cloudfront_distribution.this.ordered_cache_behavior : length(o.function_association) == 0 if o.target_origin_id != "bucket"])
    error_message = "Routed paths reach their origin untouched."
  }
}

run "the_headers_function_carries_the_build_table" {
  command = plan

  assert {
    condition     = strcontains(aws_cloudfront_function.headers.code, "\"Content-Security-Policy\": \"default-src 'self'") && strcontains(aws_cloudfront_function.headers.code, "var REMOVED = [];")
    error_message = "The function holds _headers.json as the build wrote it, in its order, and removes nothing on web-static."
  }
  assert {
    condition     = aws_cloudfront_function.headers.runtime == "cloudfront-js-2.0" && aws_cloudfront_function.headers.publish
    error_message = "The function is published on the current CloudFront Functions runtime."
  }
}

run "the_frames_origin_serves_its_files_only_without_cookies" {
  command = plan
  variables {
    bucket         = "web-frames"
    bucket_name    = "nexgile-staging-web-frames"
    origin         = { host = "nexgile-staging-web-frames.s3.us-east-2.amazonaws.com" }
    host_name      = "frames.staging.example-frames.com"
    headers_file   = "tests/fixtures/frames/_headers.json"
    api_origin_url = null
    frames_only    = true
  }

  assert {
    condition     = aws_cloudfront_distribution.this.default_root_object == "frame.html" && strcontains(aws_cloudfront_function.request.code, "var ROOT = \"/frame.html\";") && strcontains(aws_cloudfront_function.request.code, "var FALLBACK = null;")
    error_message = "The frames origin serves frame.html at / and has no fallback document."
  }
  assert {
    condition     = strcontains(aws_cloudfront_function.headers.code, "var REMOVED = [\"Set-Cookie\"];") && strcontains(aws_cloudfront_function.headers.code, "\"/kit/artifact-kit.js\"")
    error_message = "Set-Cookie is removed from every answer, and each kit file's own Content-Type applies."
  }
  assert {
    condition     = strcontains(aws_cloudfront_function.headers.code, "var TABLE = {\"/") && length(aws_cloudfront_function.headers.code) <= 10240
    error_message = "The table goes into the function without the build's line breaks and indents, so the frames' long kit table fits CloudFront's 10 KB."
  }
  assert {
    condition     = [for b in aws_cloudfront_distribution.this.ordered_cache_behavior : b.path_pattern] == ["/assets/*", "/frame.html", "/kit/*"] && aws_cloudfront_cache_policy.files["3600"].max_ttl == 3600
    error_message = "No routes; the kit is kept an hour."
  }
}

run "a_certificate_outside_us_east_1_is_refused" {
  command = plan
  variables {
    certificate_id = "arn:aws:acm:us-east-2:111111111111:certificate/00000000-0000-0000-0000-000000000000"
  }
  expect_failures = [aws_cloudfront_distribution.this]
}

run "a_headers_file_that_is_not_a_table_is_refused" {
  command = plan
  variables {
    headers_file = "tests/fixtures/not-a-table/_headers.json"
  }
  expect_failures = [aws_cloudfront_function.headers]
}

run "tls_1_3_uses_cloudfront_s_tls_1_3_policy" {
  command = plan
  variables {
    minimum_tls_version = "1.3"
  }

  assert {
    condition     = one(aws_cloudfront_distribution.this.viewer_certificate).minimum_protocol_version == "TLSv1.3_2025"
    error_message = "minimum_tls_version 1.3 picks CloudFront's TLS 1.3 security policy."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.cdn_host_name == "d111111abcdef8.cloudfront.net" && output.dns_records == [{ type = "CNAME", values = ["d111111abcdef8.cloudfront.net"] }]
    error_message = "cdn_host_name is the distribution's domain, and host_name's record a CNAME to it."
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
