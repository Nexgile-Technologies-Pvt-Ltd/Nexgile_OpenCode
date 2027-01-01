# Contract outputs of the watch module. Every provider implementation keeps this
# file byte for byte.

output "watched" {
  description = "What is told, one short name for each: the guide says what to do about each of them (docs/cloud/single-customer.md)."
  value       = sort(local.outputs.watched)
}

output "probe" {
  description = "The address that is asked from outside."
  value       = "https://${var.app_host}${local.probe.path}"
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
