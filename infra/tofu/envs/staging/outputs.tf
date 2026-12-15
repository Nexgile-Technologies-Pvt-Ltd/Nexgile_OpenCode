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

output "operator_role_id" {
  description = "The role the operators take (OPS-02 step 8); empty until Aryan names them."
  value       = module.access.operator_role_id
}

output "support_role_id" {
  description = "The read-only support role (OPS-02 step 8); empty until Aryan names its people."
  value       = module.access.support_role_id
}

output "break_glass_alert_id" {
  description = "The topic every break-glass session is announced on; OPS-04's paging subscribes to it by hand."
  value       = module.access.break_glass_alert_id
}

output "drift_role_id" {
  description = "The read-only role the nightly drift check takes in this account (the repository variable NEXGILE_<ENV>_DRIFT_ROLE_ARN, OPS-03); the state comes through envs/ops' state_reader_role_ids for this environment."
  value       = module.ci_access.drift_role_id
}

output "launch_status_role_id" {
  description = "The role the weekly Launch check takes for the launch status (the repository variable NEXGILE_LAUNCH_STATUS_ROLE_ARN, production's)."
  value       = module.ci_access.launch_status_role_id
}

output "backup_jobs" {
  description = "OPS-06's jobs: the daily dump's role (envs/backup's environments.<env> writer) and, in staging, what the DR drill workflow needs: its role (the repository variable NEXGILE_DR_DRILL_ROLE_ARN), the check job, its cluster, subnets and security group."
  value = {
    dump_role      = one([for d in module.backup_dump : d.identity])
    dump_log       = one([for d in module.backup_dump : d.log_id])
    drill_job      = one([for d in module.dr_drill : d.job_id])
    drill_cluster  = one([for d in module.dr_drill : d.job_cluster_id])
    drill_subnets  = var.backups.dr_drill ? module.network.private_subnet_ids : []
    drill_group    = one([for d in module.dr_drill : d.network_identity])
    drill_log      = one([for d in module.dr_drill : d.log_id])
    drill_role_arn = module.ci_access.dr_drill_role_id
    drill_database = module.postgres.identifier
  }
}
