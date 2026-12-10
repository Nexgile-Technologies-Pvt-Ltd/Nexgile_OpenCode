output "cluster_id" {
  description = "The cluster's name, nexgile-<env>; api-service and runner-hosts add their node pools and namespaces to it."
  value       = local.outputs.cluster_id
}

output "api_endpoint" {
  description = "HTTPS address of the Kubernetes API, for the environment's kubernetes provider."
  value       = local.outputs.api_endpoint
}

output "ca_certificate" {
  description = "The cluster's certificate authority, base64-encoded PEM, for the environment's kubernetes provider."
  value       = local.outputs.ca_certificate
}

output "namespaces" {
  description = "The namespaces the modules use: one per api-service instance (nexgile-<name>) and the runners' (nexgile-runners)."
  value       = local.namespaces
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
