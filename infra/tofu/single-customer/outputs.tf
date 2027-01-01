# What the next person needs to know: whoever delegates the domains, fills in the
# secrets, copies the images and the web app, and points a tool at the cluster.

output "env" {
  description = "The name that every resource carries: cust and the customer's name."
  value       = local.env
}

output "address" {
  description = "Where people open the product."
  value       = local.public_url
}

output "previews_address" {
  description = "What the previews of apps have their names below; null without customer.previews_domain."
  value       = one(module.previews[*].address)
}

output "name_servers" {
  description = "Name servers of each domain: whoever owns the domain delegates it to them, once."
  value = merge(
    {
      (local.c.domain)        = module.dns.name_servers
      (local.c.frames_domain) = module.dns_frames.name_servers
    },
    { for zone in module.dns_previews : local.c.previews_domain => zone.name_servers },
  )
}

output "secrets_to_fill" {
  description = "The secrets that a person fills in, with where each one is. OpenTofu never sees a value."
  value       = module.secrets.secret_paths
}

output "registry" {
  description = "Where the images of a version are copied to, by name."
  value       = module.registry.repository_urls
}

output "sites" {
  description = "The buckets that the two halves of the web app are copied into."
  value       = { app = module.object_storage.bucket_names["web-static"], frames = module.object_storage.bucket_names["web-frames"] }
}

output "cluster" {
  description = "The cluster's id, address and certificate, for the kubernetes provider and kubectl."
  value = {
    id             = module.cluster.cluster_id
    api_endpoint   = module.cluster.api_endpoint
    ca_certificate = module.cluster.ca_certificate
  }
}

output "database" {
  description = "The database's address, and where its administrator's password is."
  value = {
    endpoint         = module.postgres.endpoint
    port             = module.postgres.port
    identifier       = module.postgres.identifier
    admin_secret_ref = module.postgres.admin_secret_ref
  }
}

output "platform_api" {
  description = "Who platform-api is in the cloud, the key that its own keys are wrapped with, and the settings it starts with (no secret among them)."
  value = {
    identity    = module.object_storage.platform_api_identity
    principal   = module.object_storage.platform_api_principal
    keys_key_id = module.kms.key_ids["workspace-secrets"]
    environment = module.api.environment
    # Where the runners reach it: has to be RUNNER_K8S_PLATFORM_URL's host.
    internal_address = module.api.internal_address
  }
}

output "mail" {
  description = "The cloud's mail server for PLATFORM_SMTP_URL. Null with a mail server of the company, or none."
  value       = one([for m in module.mail : { host = m.smtp_host, port = m.smtp_port, domain = m.domain }])
}

output "leaves_from" {
  description = "The fixed addresses that everything leaves from: a company's firewall, Git server or proxy lets exactly these in."
  value       = module.network.nat_egress_ips
}

output "watched" {
  description = "What the cloud tells customer.alert_recipients by email, one short name for each (docs/cloud/single-customer.md says what to do)."
  value       = module.watch.watched
}
