# Contract outputs of the kms module. Every provider implementation keeps this
# file byte for byte and defines local.outputs with these keys.

output "key_ids" {
  description = "Key identifier per purpose (data, workspace-secrets, backups)."
  value       = local.outputs.key_ids
}

output "replica_key_ids" {
  description = "Key identifier per purpose in replica_region (the replica of each key); empty without one."
  value       = local.outputs.replica_key_ids
}

output "key_aliases" {
  description = "Readable alias per purpose: nexgile-<env>-<purpose>."
  value       = local.key_aliases
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
