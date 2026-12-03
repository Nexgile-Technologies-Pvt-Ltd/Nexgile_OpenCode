# Contract outputs of the runner-hosts module (OPS-11). Every provider
# implementation keeps this file byte for byte and defines local.outputs with
# these keys.

output "host_pool_id" {
  description = "Identifier of the host pool (node pool or the managed service's pool) runners are scheduled on."
  value       = local.outputs.host_pool_id
}

output "runtime_class_name" {
  description = "The sandboxed runtime or microVM class each runner is created with (shown in OPS-11's acceptance check)."
  value       = local.outputs.runtime_class_name
}

output "runner_identity" {
  description = "Workload identity of the runners: may pull image_repository by digest and nothing else (no cloud credentials inside a runner)."
  value       = local.outputs.runner_identity
}

output "volume_storage_class" {
  description = "Storage class of workspace volumes, encrypted with kms_key_id and with snapshots enabled."
  value       = local.outputs.volume_storage_class
}

output "egress_ips" {
  description = "The fixed public addresses runner traffic leaves through (to publish for customers who allow-list)."
  value       = var.egress.nat_egress_ips
}

output "network_rules" {
  description = "What a runner may reach and who may reach it (OPS-11 step 5); the provider renders these in its own resources."
  value       = local.network_rules
}

output "runner_settings" {
  description = "What every runner gets: user, mounts, capabilities, runtime and limits per resource class (OPS-11 step 3, RUN-09)."
  value       = local.runner_settings
}

output "volume_policy" {
  description = "Size bounds, encryption and snapshot tags of workspace volumes (OPS-11 step 4)."
  value       = local.volume_policy
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
