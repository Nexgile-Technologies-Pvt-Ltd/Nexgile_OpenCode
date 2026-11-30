# Contract outputs of the network module. Every provider implementation keeps
# this file byte for byte and defines local.outputs with these keys.

output "network_id" {
  description = "Identifier of the network."
  value       = local.outputs.network_id
}

output "private_subnet_ids" {
  description = "Private subnets, one per zone, in the order of var.zones."
  value       = local.outputs.private_subnet_ids
}

output "runner_subnet_ids" {
  description = "Runner subnets (OPS-11), one per zone, in the order of var.zones; no database or service runs in them."
  value       = local.outputs.runner_subnet_ids
}

output "public_subnet_ids" {
  description = "Public subnets (load balancer and NAT only), one per zone, in the order of var.zones."
  value       = local.outputs.public_subnet_ids
}

output "nat_egress_ips" {
  description = "Fixed public addresses all outbound traffic from private subnets leaves through (published for customers who allow-list)."
  value       = local.outputs.nat_egress_ips
}

output "private_subnet_cidrs" {
  description = "IPv4 range of each private subnet, in the order of var.zones."
  value       = local.private_subnet_cidrs
}

output "runner_subnet_cidrs" {
  description = "IPv4 range of each runner subnet, in the order of var.zones."
  value       = local.runner_subnet_cidrs
}

output "public_subnet_cidrs" {
  description = "IPv4 range of each public subnet, in the order of var.zones."
  value       = local.public_subnet_cidrs
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
