# Contract outputs of the scheduled-job module. Every provider implementation
# keeps this file byte for byte and defines local.outputs with these keys.

output "job_id" {
  description = "What starts a run by hand (a drill's workflow, an operator): on AWS the ECS task definition family, run in job_cluster_id."
  value       = local.outputs.job_id
}

output "job_cluster_id" {
  description = "Where a run starts: on AWS the ECS cluster's ARN."
  value       = local.outputs.job_cluster_id
}

output "identity" {
  description = "The job's own identity (on AWS its task role's ARN): what a bucket policy in another account names to let it write, for example."
  value       = local.outputs.identity
}

output "secret_reader" {
  description = "The identity that reads the job's secret_refs for it (on AWS the task's execution role, which the container never gets): the secrets module's readers name it."
  value       = local.outputs.secret_reader
}

output "network_identity" {
  description = "What the database's allowed_from names so the job reaches it (on AWS its security group)."
  value       = local.outputs.network_identity
}

output "starter_permissions" {
  description = "The provider's permissions that start a run of this job and read its log, for the role a workflow takes (ci-access's dr-drill role): on AWS IAM statements."
  value       = local.outputs.starter_permissions
}

output "log_id" {
  description = "Where the job's log is (on AWS the CloudWatch log group)."
  value       = local.outputs.log_id
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
