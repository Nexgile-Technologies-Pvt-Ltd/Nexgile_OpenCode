# Contract outputs of the object-storage module. Every provider implementation
# keeps this file byte for byte and defines local.outputs with these keys.

output "bucket_names" {
  description = "Bucket name by key: <name_prefix>-<env>-<key> (OBJECT_STORAGE_BUCKET is objects, OBJECT_STORAGE_EXPORTS_BUCKET is exports)."
  value       = local.bucket_names
}

output "bucket_settings" {
  description = "The settings each bucket carries (PLT-17 step 10)."
  value       = local.bucket_settings
}

output "endpoint" {
  description = "Server-side endpoint (OBJECT_STORAGE_ENDPOINT); empty for the provider's default."
  value       = local.outputs.endpoint
}

output "public_endpoint" {
  description = "Endpoint used in signed URLs, reachable from the browser (OBJECT_STORAGE_PUBLIC_ENDPOINT)."
  value       = local.outputs.public_endpoint
}

output "platform_api_identity" {
  description = "The read-write identity platform-api uses (workload identity where the provider has one)."
  value       = local.outputs.platform_api_identity
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
