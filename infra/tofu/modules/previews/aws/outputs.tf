# Contract outputs of the previews module. Every provider implementation keeps
# this file byte for byte and defines local.outputs.

output "address" {
  description = "What the previews have their names below, as PLATFORM_PREVIEWS_ADDRESS takes it."
  value       = local.address
}

output "host_pattern" {
  description = "The names that the edge answers for: every one below the domain."
  value       = local.host_pattern
}

output "dns_records" {
  description = "Records that point every name below the domain at the edge, as the dns-tls module's records take them ({ type, values })."
  value       = local.outputs.dns_records
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
