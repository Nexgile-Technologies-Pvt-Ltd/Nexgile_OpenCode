# Provider-neutral part of the secrets module. Every provider implementation
# keeps this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  # Path prefix in the secret manager: nexgile/<env>/<NAME>.
  secret_paths = { for n in var.names : n => "nexgile/${var.env}/${n}" }

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "secrets"
  })
}
