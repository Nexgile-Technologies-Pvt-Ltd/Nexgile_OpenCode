# Provider-neutral part of the kms module. Every provider implementation keeps
# this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  key_aliases = { for p in var.purposes : p => "nexgile-${var.env}-${p}" }

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "kms"
  })
}
