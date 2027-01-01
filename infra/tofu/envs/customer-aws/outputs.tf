# What the next person needs to know (infra/tofu/single-customer/outputs.tf says more
# of each). One output for each thing: after the first apply, which makes only the
# base, those of the base are there already.

output "env" {
  description = "The name that every resource carries."
  value       = module.installation.env
}

output "address" {
  description = "Where people open the product."
  value       = module.installation.address
}

output "previews_address" {
  description = "What the previews of apps have their names below; null without previews_domain."
  value       = module.installation.previews_address
}

output "name_servers" {
  description = "Name servers of each domain: whoever owns the domain delegates it to them, once."
  value       = module.installation.name_servers
}

output "secrets_to_fill" {
  description = "The secrets that a person fills in, with where each one is."
  value       = module.installation.secrets_to_fill
}

output "registry" {
  description = "Where the images of a version are copied to, by name."
  value       = module.installation.registry
}

output "sites" {
  description = "The buckets that the two halves of the web app are copied into."
  value       = module.installation.sites
}

output "cluster" {
  description = "The cluster's id, address and certificate."
  value       = module.installation.cluster
}

output "database" {
  description = "The database's address, and where its administrator's password is."
  value       = module.installation.database
}

output "mail" {
  description = "The cloud's mail server for PLATFORM_SMTP_URL. Null with a mail server of the company, or none."
  value       = module.installation.mail
}

output "leaves_from" {
  description = "The fixed addresses that everything leaves from."
  value       = module.installation.leaves_from
}

output "settings" {
  description = "The settings that platform-api starts with. No secret is among them: each of those is a path to a file."
  value       = module.installation.platform_api.environment
}

output "watched" {
  description = "What the cloud tells alert_recipients by email."
  value       = module.installation.watched
}
