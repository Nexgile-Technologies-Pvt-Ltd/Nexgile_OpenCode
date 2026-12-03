# Provider-neutral part of the secrets module. Every provider implementation
# keeps this file byte for byte.

locals {
  # Path prefix in the secret manager: nexgile/<env>/<NAME>.
  secret_paths = { for n in var.names : n => "nexgile/${var.env}/${n}" }

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "secrets"
  })
}
