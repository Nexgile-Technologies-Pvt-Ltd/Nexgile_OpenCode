# Contract outputs of the dns-tls module. Every provider implementation keeps
# this file byte for byte and defines local.outputs with these keys.

output "zone_id" {
  description = "Identifier of the zone."
  value       = local.outputs.zone_id
}

output "name_servers" {
  description = "Name servers of the zone, for the delegation from nexgile.com (Aryan sets the NS records there)."
  value       = local.outputs.name_servers
}

output "certificate_ids" {
  description = "Managed certificate identifier by host name."
  value       = local.outputs.certificate_ids
}

output "records" {
  description = "Every record the zone holds, including the SPF, DKIM and DMARC records."
  value       = local.all_records
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
