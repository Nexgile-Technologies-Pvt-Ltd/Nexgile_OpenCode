# Provider-neutral part of the registry module. Every provider implementation
# keeps this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "registry"
  })
}
