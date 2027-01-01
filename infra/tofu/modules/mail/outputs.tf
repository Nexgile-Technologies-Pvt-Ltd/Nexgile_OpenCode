# Contract outputs of the mail module. Every provider implementation keeps this
# file byte for byte.

output "smtp_host" {
  description = "Where platform-api sends email (PLATFORM_SMTP_URL is smtp://<user>:<password>@<smtp_host>:<smtp_port>). The user and the password are made by a person and go into the secret store only: a value that OpenTofu made would stand in its state."
  value       = local.outputs.smtp_host
}

output "smtp_port" {
  description = "The port of smtp_host, with STARTTLS."
  value       = 587
}

output "domain" {
  description = "The domain that email comes from; the sender address (PLATFORM_EMAIL_FROM) is on it."
  value       = var.domain
}

output "dmarc" {
  description = "The DMARC record of the domain."
  value       = { name = local.below["_dmarc"], value = local.dmarc }
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
