# What the conformance workflow's suites read after the apply (OPS-17 step 3).

output "env" {
  description = "The run's env (conf<run>), which every name carries."
  value       = local.env
}

output "cluster" {
  description = "The run's cluster: its name, private API endpoint and CA certificate."
  value = {
    id             = module.cluster.cluster_id
    api_endpoint   = module.cluster.api_endpoint
    ca_certificate = module.cluster.ca_certificate
  }
}

output "postgres" {
  description = "The run's database: endpoint, port, the admin secret's reference (never its value), and whether it is open to the internet (never)."
  value = {
    endpoint            = module.postgres.endpoint
    port                = module.postgres.port
    admin_secret_ref    = module.postgres.admin_secret_ref
    publicly_accessible = module.postgres.publicly_accessible
  }
}

output "bucket_names" {
  description = "The run's buckets by kind."
  value       = module.object_storage.bucket_names
}

output "repository_urls" {
  description = "The run's image repositories."
  value       = module.registry.repository_urls
}

output "secret_refs" {
  description = "The run's secret entries, empty until a suite fills one."
  value       = module.secrets.secret_refs
}

output "platform_api_identity" {
  description = "The identity platform-api runs as."
  value       = module.object_storage.platform_api_identity
}

output "nat_egress_ips" {
  description = "The run's fixed egress addresses."
  value       = module.network.nat_egress_ips
}
