output "buckets" {
  description = "Each environment's dump bucket (its dump job's BACKUP_BUCKET), by environment."
  value       = { for env, b in aws_s3_bucket.backups : env => b.id }
}

output "key_id" {
  description = "ARN of the key the dumps are encrypted with."
  value       = aws_kms_key.backups.arn
}

output "access_log_bucket" {
  description = "Bucket that logs every request to the dump buckets."
  value       = aws_s3_bucket.access_logs.id
}
