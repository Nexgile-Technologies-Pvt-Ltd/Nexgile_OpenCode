# Contract outputs of the ci-access module. Every provider implementation
# keeps this file byte for byte and defines local.outputs with these keys.

output "deploy_role_id" {
  description = "Identifier of the deploy role a GitHub Actions job assumes through OIDC."
  value       = local.outputs.deploy_role_id
}

output "launch_status_role_id" {
  description = "Identifier of the launch-status role (OPS-10): it may only start the platform-api task scripts/launch-status.ts and read its output."
  value       = local.outputs.launch_status_role_id
}

output "launch_status_oidc_subject" {
  description = "Exact subject the launch-status role trusts: repo:<owner>/<name>:environment:<env>-launch-status."
  value       = local.launch_status_oidc_subject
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
