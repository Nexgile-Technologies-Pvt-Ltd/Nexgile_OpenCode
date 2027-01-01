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

output "driver_settings" {
  description = "Further platform-api settings its storage driver needs on this cloud (OBJECT_STORAGE_REGION on AWS and OCI; OBJECT_STORAGE_AZURE_ACCOUNT and OBJECT_STORAGE_AZURE_RESOURCE_ID on Azure), merged into its environment; empty where it needs none."
  value       = local.outputs.driver_settings
}

output "cdn_origins" {
  description = "Where a CDN reads web-static and web-frames, by bucket key: the origin's host name, and the resource a private connection from the CDN targets (empty where the CDN signs its reads instead)."
  value       = local.outputs.cdn_origins
}

output "platform_api_identity" {
  description = "The read-write identity platform-api uses (workload identity where the provider has one)."
  value       = local.outputs.platform_api_identity
}

output "platform_api_principal" {
  description = "That identity as rights are given to it: the secrets module's readers, and the key that platform-api wraps its own keys with. The same as platform_api_identity, except on Azure, where a right goes to the managed identity's principal id."
  value       = local.outputs.platform_api_principal
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}

output "replica" {
  description = "Where platform-api repeats every deletion in the objects bucket (OBJECT_STORAGE_REPLICA_BUCKET, _ENDPOINT and _REGION): the replica bucket where the cloud has one (AWS); null where the bucket keeps its second copy itself, or without replica_region."
  value       = local.outputs.replica
}
