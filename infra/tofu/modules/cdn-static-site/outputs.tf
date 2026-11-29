# Contract outputs of the cdn-static-site module. Every provider
# implementation keeps this file byte for byte and defines local.outputs.

output "cdn_host_name" {
  description = "Host name of the CDN distribution, the target of host_name's CNAME (or alias) record."
  value       = local.outputs.cdn_host_name
}

output "routes" {
  description = "Path routes to other origins, in order; every one is uncached."
  value       = local.routes
}

output "default_document" {
  description = "Document served at /: index.html for web-static, frame.html for web-frames."
  value       = local.default_document
}

output "fallback_document" {
  description = "Document served for unknown paths (shell routes): index.html for web-static, none for web-frames."
  value       = local.fallback_document
}

output "minimum_tls_version" {
  description = "Lowest TLS version accepted; http:// is always redirected to https://."
  value       = var.minimum_tls_version
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
