# What the people applying the environment, and OPS-03's pipeline, read from it.

output "app_url" {
  description = "The web app's origin; its API shares it."
  value       = local.public_url
}

output "frames_url" {
  description = "The frames origin (WEB-13)."
  value       = "https://${local.frames_host}"
}

output "name_servers" {
  description = "Name servers of the environment's two zones, which Aryan delegates the domains to."
  value       = { (var.domain) = module.dns.name_servers, (var.frames_domain) = module.dns_frames.name_servers }
}

output "cluster_id" {
  description = "The cluster platform-api and the runners share."
  value       = module.cluster.cluster_id
}

output "registry_urls" {
  description = "Where OPS-03 pushes the platform-api and cloud-runner images."
  value       = module.registry.repository_urls
}

output "deploy_role_id" {
  description = "The role GitHub Actions assumes for this environment (OPS-03)."
  value       = module.ci_access.deploy_role_id
}

output "secret_paths" {
  description = "The secret manager entries a person fills in before platform-api starts; the values never pass through OpenTofu."
  value       = module.secrets.secret_paths
}

output "database_endpoint" {
  description = "PostgreSQL's address inside the network, for the role bootstrap (infra/db/bootstrap-roles.sql)."
  value       = module.postgres.endpoint
}

output "nat_egress_ips" {
  description = "Addresses to publish for customers who allow-list."
  value       = module.network.nat_egress_ips
}
