# Provider-neutral part of the watch module. Every provider implementation keeps
# this file byte for byte.

locals {
  # It needs the database to answer, and it says nothing about anybody.
  probe = { path = "/api/v1/auth/methods", every_seconds = 30, failures = 3 }

  # A value that stays over its line this long is told.
  lines = {
    database_cpu_percent          = 85
    database_free_storage_percent = 10
    failed_requests_percent       = 5
    minutes                       = 15
  }

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "watch"
  })
}
