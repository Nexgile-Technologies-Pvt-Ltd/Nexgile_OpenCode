# Provider-neutral part of the cdn-static-site module: which paths go where,
# with which headers, and what is cached (OPS-02 step 4). Every provider
# implementation keeps this file byte for byte.

locals {
  api_forward_headers = ["Cookie", "Authorization", "Origin", "Idempotency-Key", "Sec-Fetch-Site", "Sec-Fetch-Mode", "Sec-Fetch-Dest", "Sec-Fetch-User"]

  api_routes = var.api_origin_url == null ? [] : [
    { path_pattern = "/api/*", origin_url = var.api_origin_url, websocket = true, forward_headers = local.api_forward_headers, except = [] },
    { path_pattern = "/mcp", origin_url = var.api_origin_url, websocket = false, forward_headers = local.api_forward_headers, except = [] },
    { path_pattern = "/.well-known/*", origin_url = var.api_origin_url, websocket = false, forward_headers = local.api_forward_headers, except = ["/.well-known/security.txt"] },
  ]

  # Every routed path bypasses the cache: nothing under /api/ is ever cached.
  routes = [for r in concat(local.api_routes, [for p in var.path_routes : merge(p, { except = [] })]) : merge(r, { cache = false })]

  # web-static serves index.html for shell routes (/o/<orgSlug>/...); the
  # frames origin serves frame.html and answers 404 for anything else.
  default_document  = var.bucket == "web-frames" ? "frame.html" : "index.html"
  fallback_document = var.bucket == "web-frames" ? null : "index.html"
  redirect_http     = true

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = var.bucket
  })
}
