# Provider-neutral part of the cdn-static-site module: which paths go where,
# with which headers, and what is cached (OPS-02 step 4). Every provider
# implementation keeps this file byte for byte.

locals {
  # What platform-api reads of a browser's request. Without X-CSRF-Token it
  # refuses every change the web app sends (403 csrf_invalid); Sec-Fetch-Site
  # backs the Origin check; Last-Event-ID resumes an event stream; User-Agent
  # names the device of a session and goes into the audit log. A CDN that
  # passes only the headers it is told counts them: CloudFront takes 10 in one
  # policy, and a WebSocket upgrade needs 4 of them, so the list stays at these
  # eight (Cookie and Authorization travel apart from the 10).
  api_forward_headers = ["Cookie", "Authorization", "Origin", "Idempotency-Key", "X-CSRF-Token", "Sec-Fetch-Site", "Last-Event-ID", "User-Agent"]

  api_routes = var.api_origin_url == null ? [] : [
    { path_pattern = "/api/*", origin_url = var.api_origin_url, websocket = true, forward_headers = local.api_forward_headers, except = [] },
    { path_pattern = "/mcp", origin_url = var.api_origin_url, websocket = false, forward_headers = local.api_forward_headers, except = [] },
    { path_pattern = "/.well-known/*", origin_url = var.api_origin_url, websocket = false, forward_headers = local.api_forward_headers, except = ["/.well-known/security.txt"] },
  ]

  # Paths under /api/* that a Git host calls, not a browser. It signs each
  # delivery in headers of its own, and platform-api checks that signature on
  # the raw body before anything else (modules/git/github/webhooks.ts and
  # modules/git/gitlab-webhooks.ts). They go where /api/* goes, never cached. A
  # CDN that passes every header needs nothing more. One that passes only the
  # headers it is told has no room left in /api/*'s list above, so it gives
  # each of these paths a list of its own, ahead of /api/*: without one, every
  # GitHub delivery on staging got 401, signature "missing" (16 December
  # 2026). Each list is what that route's handler reads, and no more.
  webhook_routes = var.api_origin_url == null ? [] : [
    { path_pattern = "/api/v1/webhooks/github", origin_url = var.api_origin_url, forward_headers = ["X-Hub-Signature-256", "X-GitHub-Event", "X-GitHub-Delivery"] },
    { path_pattern = "/api/v1/webhooks/gitlab/*", origin_url = var.api_origin_url, forward_headers = ["Webhook-Id", "Webhook-Timestamp", "Webhook-Signature", "X-Gitlab-Token", "X-Gitlab-Event", "X-Gitlab-Event-UUID", "Idempotency-Key"] },
  ]

  # Every routed path bypasses the cache: nothing under /api/ is ever cached.
  routes = [for r in concat(local.api_routes, [for p in var.path_routes : merge(p, { except = [] })]) : merge(r, { cache = false })]

  # web-static serves index.html for shell routes (/o/<orgSlug>/...); the
  # frames origin (WEB-13) serves frame.html and its artifact kit under /kit/,
  # and answers 404 for anything else.
  default_document  = var.bucket == "web-frames" ? "frame.html" : "index.html"
  fallback_document = var.bucket == "web-frames" ? null : "index.html"
  redirect_http     = true

  # Nothing on the frames origin ever sets a cookie (WEB-13): the CDN drops
  # any Set-Cookie from its answers, whatever the bucket's metadata says.
  removed_response_headers = var.bucket == "web-frames" ? ["Set-Cookie"] : []

  # Cache-Control for files served from the bucket (FND-08 step 6, written in
  # packages/shared/src/i18n/README.md): hashed assets are kept for a year;
  # the HTML document, and the fallback served for shell routes, is revalidated
  # on every load, so a deploy is picked up at once while unchanged chunks
  # (the locale chunk among them) stay cached.
  # On the frames origin, the kit is kept an hour (apps/web/frames/headers.ts,
  # KIT_CACHE_CONTROL; a test keeps the two equal).
  cache_rules = concat([
    { path_pattern = "/assets/*", cache_control = "public, max-age=31536000, immutable" },
    { path_pattern = "/${local.default_document}", cache_control = "no-cache" },
  ], var.bucket == "web-frames" ? [{ path_pattern = "/kit/*", cache_control = "public, max-age=3600" }] : [])
  document_cache_control = "no-cache"

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = var.bucket
  })
}
