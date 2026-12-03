# Contract outputs of the api-service module. Every provider implementation
# keeps this file byte for byte and defines local.outputs with these keys.

output "public_url" {
  description = "URL of the public load balancer (the CDN's api_origin_url); null when the service is not public."
  value       = local.outputs.public_url
}

output "load_balancer" {
  description = "The public load balancer, for a CDN that reaches it from inside the network (the CDN's api_load_balancer): { id }, on AWS the internal load balancer's ARN, which CloudFront reaches through a VPC origin. Null when the service is not public or the CDN reaches public_url over the internet."
  value       = local.outputs.load_balancer
}

output "internal_address" {
  description = "Private address of the internal listener (host:port), reachable only from internal_allowed_subnet_ids."
  value       = local.outputs.internal_address
}

output "service_identity" {
  description = "Workload identity of the service, for postgres allowed_from, object storage and secret readers."
  value       = local.outputs.service_identity
}

output "environment" {
  description = "Environment variables the service starts with: plain settings and <NAME>_FILE paths, never a secret value."
  value       = local.environment
}

output "secret_mounts" {
  description = "Each secret's reference and where it is mounted."
  value       = local.secret_mounts
}

output "edge" {
  description = "OPS-13 step 5: the per-IP rate limit (exempt_cidrs only in staging) and the body-size limit the edge enforces; null when the service is not public."
  value       = local.edge
}

output "health_check" {
  description = "Paths and port the load balancer probes."
  value       = local.health_check
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
