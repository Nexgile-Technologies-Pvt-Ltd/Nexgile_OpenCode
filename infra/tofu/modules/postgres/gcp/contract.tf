# Provider-neutral part of the postgres module. Every provider implementation
# keeps this file byte for byte.

locals {
  identifier = "nexgile-${var.env}-postgres"
  # The database has no public address in any environment: there is no input
  # to give it one, and implementations must not create one.
  publicly_accessible = false

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "database"
  })
}
