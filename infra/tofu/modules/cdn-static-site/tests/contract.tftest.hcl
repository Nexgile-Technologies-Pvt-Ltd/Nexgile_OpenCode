# Contract tests of the cdn-static-site module (OPS-02 M1): no cloud account
# needed. The default variables are the staging app host.

variables {
  env            = "staging"
  bucket         = "web-static"
  bucket_name    = "nexgile-staging-web-static"
  origin         = { host = "nexgile-staging-web-static.storage.example.invalid" }
  host_name      = "app.staging.example.com"
  certificate_id = "stub-certificate-app.staging.example.com"
  headers_file   = "apps/web/dist/_headers.json"
  api_origin_url = "https://api-lb.stub.invalid"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "web"
  }
}

run "app_host_routes_api_mcp_and_well_known_to_platform_api_uncached" {
  command = plan

  assert {
    condition     = [for r in output.routes : r.path_pattern] == ["/api/*", "/mcp", "/.well-known/*"]
    error_message = "The app host routes /api/*, /mcp and /.well-known/* to platform-api."
  }
  assert {
    condition     = alltrue([for r in output.routes : r.cache == false && r.origin_url == "https://api-lb.stub.invalid"])
    error_message = "Routed paths are never cached."
  }
  assert {
    condition     = [for r in output.webhook_routes : r.path_pattern] == ["/api/v1/webhooks/github", "/api/v1/webhooks/gitlab/*"] && alltrue([for r in output.webhook_routes : r.origin_url == "https://api-lb.stub.invalid" && startswith(r.path_pattern, "/api/")])
    error_message = "The Git hosts' webhook paths lie under /api/* and go to platform-api."
  }
  assert {
    condition     = toset(output.webhook_routes[0].forward_headers) == toset(["X-Hub-Signature-256", "X-GitHub-Event", "X-GitHub-Delivery"]) && toset(output.webhook_routes[1].forward_headers) == toset(["Webhook-Id", "Webhook-Timestamp", "Webhook-Signature", "X-Gitlab-Token", "X-Gitlab-Event", "X-Gitlab-Event-UUID", "Idempotency-Key"])
    error_message = "Each webhook path passes what its handler reads: without the signature header platform-api refuses every delivery."
  }
  assert {
    condition     = alltrue([for r in output.webhook_routes : length(r.forward_headers) <= 10 && length(setintersection(toset([for h in r.forward_headers : lower(h)]), toset(["cookie", "authorization", "x-csrf-token"]))) == 0])
    error_message = "A webhook path names at most 10 headers (CloudFront's limit for one policy) and nothing of a browser's session."
  }
  assert {
    condition     = [for r in output.routes : r.websocket] == [true, false, false]
    error_message = "WebSocket upgrades are allowed on /api/* (the gateway path)."
  }
  assert {
    condition     = length(output.routes[2].except) == 1 && contains(output.routes[2].except, "/.well-known/security.txt")
    error_message = "security.txt stays a static file of the web app."
  }
  assert {
    condition     = alltrue([for r in output.routes : length(setsubtract(toset(["Cookie", "Authorization", "Origin", "Idempotency-Key", "X-CSRF-Token", "Sec-Fetch-Site", "Last-Event-ID", "User-Agent"]), toset(r.forward_headers))) == 0])
    error_message = "Cookie, Authorization, Origin, Idempotency-Key, X-CSRF-Token, Sec-Fetch-Site, Last-Event-ID and User-Agent pass unchanged: without X-CSRF-Token platform-api refuses every change the web app sends."
  }
  assert {
    condition     = alltrue([for r in output.routes : length(r.forward_headers) - length([for h in r.forward_headers : h if contains(["cookie", "authorization"], lower(h))]) <= 6])
    error_message = "A route passes at most 6 headers besides Cookie and Authorization: CloudFront takes 10 in one policy and a WebSocket upgrade needs 4."
  }
  assert {
    condition     = output.default_document == "index.html" && output.fallback_document == "index.html" && output.minimum_tls_version == "1.2"
    error_message = "The web app falls back to index.html for shell routes; TLS 1.2 or later."
  }
  assert {
    condition     = output.cdn_host_name != "" && length(output.dns_records) >= 1 && output.tags["nexgile:service"] == "web-static"
    error_message = "Every output of the contract must be present."
  }
  assert {
    condition     = length(output.removed_response_headers) == 0 && length([for r in output.cache_rules : r if r.path_pattern == "/kit/*"]) == 0
    error_message = "The web app's own host removes no header and has no kit rule (that is the frames origin's)."
  }
}

run "hashed_assets_cached_a_year_and_the_document_never" {
  command = plan

  assert {
    condition     = output.cache_rules[0].path_pattern == "/assets/*" && output.cache_rules[0].cache_control == "public, max-age=31536000, immutable"
    error_message = "Hashed assets are cached for a year as immutable (FND-08 step 6)."
  }
  assert {
    condition     = output.cache_rules[1].path_pattern == "/index.html" && output.cache_rules[1].cache_control == "no-cache" && output.document_cache_control == "no-cache"
    error_message = "index.html and shell routes are revalidated on every load."
  }
  assert {
    condition     = length([for r in output.cache_rules : r if startswith(r.path_pattern, "/api")]) == 0
    error_message = "No cache rule may cover a routed API path."
  }
}

run "frames_host_serves_frame_html_and_its_kit_only" {
  command = plan
  variables {
    bucket         = "web-frames"
    bucket_name    = "nexgile-staging-web-frames"
    origin         = { host = "nexgile-staging-web-frames.storage.example.invalid" }
    host_name      = "frames.staging.example-frames.com"
    certificate_id = "stub-certificate-frames"
    headers_file   = "apps/web/dist-frames/_headers.json"
    api_origin_url = null
    frames_only    = true
  }

  assert {
    condition     = length(output.routes) == 0 && length(output.webhook_routes) == 0 && output.default_document == "frame.html" && output.fallback_document == null
    error_message = "The frames origin has no routes, serves frame.html and no fallback."
  }
  assert {
    condition     = output.cache_rules[1].path_pattern == "/frame.html" && output.cache_rules[1].cache_control == "no-cache"
    error_message = "frame.html is revalidated on every load."
  }
  assert {
    condition     = output.cache_rules[2].path_pattern == "/kit/*" && output.cache_rules[2].cache_control == "public, max-age=3600"
    error_message = "The artifact kit (WEB-13) is served under /kit/ and kept an hour."
  }
  assert {
    condition     = jsonencode(output.removed_response_headers) == jsonencode(["Set-Cookie"])
    error_message = "The frames origin never sets a cookie (WEB-13)."
  }
}

run "frames_host_with_api_route_is_refused" {
  command = plan
  variables {
    bucket      = "web-frames"
    frames_only = true
  }
  expect_failures = [var.frames_only]
}

run "frames_bucket_without_frames_only_is_refused" {
  command = plan
  variables {
    bucket         = "web-frames"
    api_origin_url = null
  }
  expect_failures = [var.frames_only]
}

run "http_api_origin_is_refused" {
  command = plan
  variables {
    api_origin_url = "http://api-lb.stub.invalid"
  }
  expect_failures = [var.api_origin_url]
}

run "an_origin_given_as_a_url_is_refused" {
  command = plan
  variables {
    origin = { host = "https://nexgile-staging-web-static.s3.us-east-2.amazonaws.com/" }
  }
  expect_failures = [var.origin]
}

run "route_dropping_the_cookie_header_is_refused" {
  command = plan
  variables {
    path_routes = [{ path_pattern = "/extra/*", origin_url = "https://x.stub.invalid", forward_headers = ["Authorization", "Origin", "Idempotency-Key"] }]
  }
  expect_failures = [var.path_routes]
}

run "tls_1_1_is_refused" {
  command = plan
  variables {
    minimum_tls_version = "1.1"
  }
  expect_failures = [var.minimum_tls_version]
}

run "other_bucket_is_refused" {
  command = plan
  variables {
    bucket = "objects"
  }
  expect_failures = [var.bucket]
}

run "headers_file_is_required" {
  command = plan
  variables {
    headers_file = "apps/web/dist/headers.txt"
  }
  expect_failures = [var.headers_file]
}

run "the_api_edge_and_load_balancer_come_with_the_api_route" {
  command = plan
  variables {
    api_load_balancer = { id = "stub-load-balancer:staging:platform-api" }
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 52428800, status = 413 }
    }
  }

  assert {
    condition     = length(output.routes) >= 3
    error_message = "The API's edge and load balancer are accepted with the API route."
  }
}

run "a_load_balancer_without_the_api_route_is_refused" {
  command = plan
  variables {
    api_origin_url    = null
    api_load_balancer = { id = "stub-load-balancer:staging:platform-api" }
  }
  expect_failures = [var.api_load_balancer]
}

run "a_body_limit_over_50_mb_is_refused" {
  command = plan
  variables {
    api_edge = {
      rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = [] }
      max_body   = { bytes = 104857600, status = 413 }
    }
  }
  expect_failures = [var.api_edge]
}
