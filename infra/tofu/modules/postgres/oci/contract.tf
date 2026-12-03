# Provider-neutral part of the postgres module. Every provider implementation
# keeps this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  identifier = "nexgile-${var.env}-postgres"
  # The database has no public address in any environment: there is no input
  # to give it one, and implementations must not create one.
  publicly_accessible = false

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "database"
  })
}
