# Contract outputs of the access module. Every provider implementation keeps
# this file byte for byte and defines local.outputs with these keys.

output "operator_role_id" {
  description = "The operator role, which operator_principals take; empty without operator_principals."
  value       = local.outputs.operator_role_id
}

output "support_role_id" {
  description = "The read-only support role, which support_principals take; empty without support_principals."
  value       = local.outputs.support_role_id
}

output "kubernetes_groups" {
  description = "The Kubernetes group of each role in the cluster: operator, support, launch-status and drift."
  value = {
    operator      = local.operator_group
    support       = local.support_group
    launch-status = local.launch_status_group
    drift         = local.drift_group
  }
}

output "task_commands" {
  description = "api-service's task_commands: the commands of the platform-api image each Kubernetes group may start as a one-off task (args true: followed by arguments)."
  value       = local.task_commands
}

output "break_glass_alert_id" {
  description = "Where every break-glass session is announced (on AWS an SNS topic): OPS-04's paging integration subscribes to it by hand (docs/cloud/infrastructure.md)."
  value       = local.outputs.break_glass_alert_id
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
