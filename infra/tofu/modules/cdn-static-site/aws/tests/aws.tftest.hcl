# Tests of the AWS cdn-static-site folder (OPS-02 M2) on a mocked provider: no
# account. The _headers.json fixtures come from the web build's own builders
# (apps/web/build/security-headers.ts and apps/web/frames/headers.ts).

mock_provider "aws" {
  mock_data "aws_s3_bucket" {
    defaults = {
      bucket_regional_domain_name = "nexgile-staging-web-static.s3.us-east-2.amazonaws.com"
    }
  }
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
    error_message = "The bucket origin is the bucket's regional endpoint."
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
    condition     = [for b in aws_cloudfront_distribution.this.ordered_cache_behavior : b.path_pattern] == ["/.well-known/security.txt", "/api/*", "/mcp", "/.well-known/*", "/assets/*", "/index.html"]
    error_message = "security.txt stays on the bucket ahead of /.well-known/*, then the API routes, then the cache rules."
  }
  assert {
    condition     = alltrue([for b in slice(aws_cloudfront_distribution.this.ordered_cache_behavior, 1, 4) : b.target_origin_id == "route-0" && length(b.allowed_methods) == 7])
    error_message = "/api/*, /mcp and /.well-known/* go to the API origin with every method."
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
    condition     = toset(one(one(aws_cloudfront_origin_request_policy.routes["0"].headers_config).headers).items) == toset(["Origin", "Idempotency-Key", "Sec-Fetch-Site", "Sec-Fetch-Mode", "Sec-Fetch-Dest", "Sec-Fetch-User", "Sec-WebSocket-Key", "Sec-WebSocket-Version", "Sec-WebSocket-Protocol", "Sec-WebSocket-Extensions"])
    error_message = "/api/* passes the contract's headers and a WebSocket upgrade's."
  }
  assert {
    condition     = !contains(one(one(aws_cloudfront_origin_request_policy.routes["1"].headers_config).headers).items, "Sec-WebSocket-Key")
    error_message = "Only a WebSocket route passes the upgrade headers."
  }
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
    condition     = output.cdn_host_name == "d111111abcdef8.cloudfront.net"
    error_message = "cdn_host_name is the distribution's domain, the target of host_name's alias record."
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
