# Contract outputs of the registry module. Every provider implementation keeps
# this file byte for byte and defines local.outputs with these keys.

output "repository_urls" {
  description = "Push and pull URL per repository."
  value       = local.outputs.repository_urls
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
