# Contract outputs of the budgets module (the contract has no provider
# outputs). Every provider implementation keeps this file byte for byte.

output "alerts" {
  description = "Every alert the budget sends: kind (actual or forecast), percent and amount in US dollars."
  value       = local.alerts
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
