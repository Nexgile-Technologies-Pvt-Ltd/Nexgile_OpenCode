# Contract outputs of the secrets module. Every provider implementation keeps
# this file byte for byte and defines local.outputs with these keys.

output "secret_refs" {
  description = "Reference (never the value) of each secret, by name, for api-service's secret_refs."
  value       = local.outputs.secret_refs
}

output "secret_paths" {
  description = "Path of each secret in the secret manager: nexgile/<env>/<NAME>."
  value       = local.secret_paths
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
