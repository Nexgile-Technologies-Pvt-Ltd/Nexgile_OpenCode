output "state_bucket" {
  description = "Bucket that holds every environment's OpenTofu state."
  value       = module.state.bucket_names["tofu-state"]
}

output "state_key_ids" {
  description = "Keys of the ops environment by purpose (the state bucket uses data)."
  value       = module.kms.key_ids
}

output "audit_bucket" {
  description = "Bucket the organisation's CloudTrail trail writes to."
  value       = aws_s3_bucket.audit.id
}

output "audit_trail" {
  description = "ARN of the organisation's CloudTrail trail."
  value       = aws_cloudtrail.organization.arn
}

output "state_reader_role_ids" {
  description = "The role per environment the nightly drift check takes here to read that environment's state, and only it (the repository variables NEXGILE_<ENV>_STATE_READER_ROLE_ARN, OPS-03)."
  value       = { for env, role in aws_iam_role.state_reader : env => role.arn }
}
