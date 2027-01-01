# Contract outputs of the cdn-static-site module. Every provider
# implementation keeps this file byte for byte and defines local.outputs.

output "cdn_host_name" {
  description = "Where the CDN answers: the distribution's host name on AWS, the load balancer's IPv4 address on Google Cloud, the Front Door endpoint's host name on Azure. host_name's records are dns_records."
  value       = local.outputs.cdn_host_name
}

output "dns_records" {
  description = "Records that point host_name at the CDN, as the dns-tls module's records take them ({ type, values }): a CNAME to the distribution on AWS and to the Front Door endpoint on Azure; A and AAAA records to the load balancer's addresses on Google Cloud, which has no host name."
  value       = local.outputs.dns_records
}

output "api_cdn_origin_id" {
  description = "Where the CDN reaches the API inside the network, for a second site in front of the same API (the previews module): on AWS the id of the CloudFront VPC origin, null elsewhere and without api_load_balancer."
  value       = local.outputs.api_cdn_origin_id
}

output "routes" {
  description = "Path routes to other origins, in order; every one is uncached."
  value       = local.routes
}

output "webhook_routes" {
  description = "Paths under the API's routes that a Git host calls with its signature in headers of its own ({ path_pattern, origin_url, forward_headers }). They go where /api/* goes, uncached; a CDN that passes only the headers it is told gives each its own list, ahead of /api/*."
  value       = local.webhook_routes
}

output "default_document" {
  description = "Document served at /: index.html for web-static, frame.html for web-frames."
  value       = local.default_document
}

output "fallback_document" {
  description = "Document served for unknown paths (shell routes): index.html for web-static, none for web-frames."
  value       = local.fallback_document
}

output "cache_rules" {
  description = "Cache-Control by path for files from the bucket: hashed /assets/* for a year, the document no-cache (FND-08 step 6)."
  value       = local.cache_rules
}

output "removed_response_headers" {
  description = "Headers the CDN removes from every answer: Set-Cookie on the frames origin (WEB-13), none on web-static."
  value       = local.removed_response_headers
}

output "document_cache_control" {
  description = "Cache-Control of the default and fallback documents, including shell routes."
  value       = local.document_cache_control
}

output "minimum_tls_version" {
  description = "Lowest TLS version accepted; http:// is always redirected to https://."
  value       = var.minimum_tls_version
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
