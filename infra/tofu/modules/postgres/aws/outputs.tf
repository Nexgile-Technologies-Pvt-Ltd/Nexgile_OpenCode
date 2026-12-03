# Contract outputs of the postgres module. Every provider implementation keeps
# this file byte for byte and defines local.outputs with these keys.

output "endpoint" {
  description = "Private host name of the primary."
  value       = local.outputs.endpoint
}

output "port" {
  description = "Port of the primary."
  value       = local.outputs.port
}

output "admin_secret_ref" {
  description = "Reference (never the value) of the admin credentials, used only by the one-off role bootstrap (infra/db/bootstrap-roles.sql)."
  value       = local.outputs.admin_secret_ref
}

output "ca_bundle" {
  description = "CA bundle that verifies the server certificate (TLS is required)."
  value       = local.outputs.ca_bundle
}

output "identifier" {
  description = "Name of the database instance: nexgile-<env>-postgres."
  value       = local.identifier
}

output "publicly_accessible" {
  description = "Always false."
  value       = local.publicly_accessible
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
