# Contract outputs of the ci-access module. Every provider implementation
# keeps this file byte for byte and defines local.outputs with these keys.

output "deploy_role_id" {
  description = "Identifier of the deploy role a GitHub Actions job assumes through OIDC."
  value       = local.outputs.deploy_role_id
}

output "deploy_principal_id" {
  description = "The deploy identity as a cluster's access rules name it (the cluster module's deployer_identities): on Azure the managed identity's object id, which role assignments take; on the other clouds the same as deploy_role_id."
  value       = local.outputs.deploy_principal_id
}

output "launch_status_role_id" {
  description = "Identifier of the launch-status role (OPS-10): it may only start the platform-api task scripts/launch-status.ts and read its output."
  value       = local.outputs.launch_status_role_id
}

output "launch_status_oidc_subject" {
  description = "Exact subject the launch-status role trusts: repo:<owner>/<name>:environment:<env>-launch-status."
  value       = local.launch_status_oidc_subject
}

output "dr_drill_role_id" {
  description = "Identifier of the DR drill role (OPS-06): it may only start the drill's scheduled-job and read its log. Empty when dr_drill_permissions is."
  value       = local.outputs.dr_drill_role_id
}

output "dr_drill_oidc_subject" {
  description = "Exact subject the DR drill role trusts: repo:<owner>/<name>:environment:<env>-dr-drill."
  value       = local.dr_drill_oidc_subject
}

output "drift_role_id" {
  description = "Identifier of the drift role (OPS-03): it may read the environment's settings for `tofu plan`, never what its stores hold. Empty on a cloud without one."
  value       = local.outputs.drift_role_id
}

output "drift_oidc_subject" {
  description = "Exact subject the drift role trusts: repo:<owner>/<name>:environment:<env>-drift."
  value       = local.drift_oidc_subject
}

output "oidc_issuer" {
  description = "Issuer the role trusts: GitHub Actions."
  value       = local.oidc_issuer
}

output "oidc_subject" {
  description = "Exact subject the role trusts: repo:<owner>/<name>:environment:<env>."
  value       = local.oidc_subject
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
