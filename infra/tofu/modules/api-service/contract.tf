# Provider-neutral part of the api-service module: the environment the
# service starts with and where secrets are mounted. Every provider
# implementation keeps this file byte for byte.

locals {
  secret_mounts = { for k, s in var.secret_refs : k => {
    ref  = s.ref
    as   = s.as
    path = s.as == "file" ? "/run/secrets/${k}" : null
  } }

  # Plain settings plus <NAME>_FILE for every secret mounted as a file. The
  # values of secrets mounted as env are injected by the platform at start.
  environment = merge(
    var.env_vars,
    { NEXGILE_ENV = var.env },
    { for k, s in var.secret_refs : "${k}_FILE" => "/run/secrets/${k}" if s.as == "file" },
  )

  health_check = {
    liveness_path  = var.health_path
    readiness_path = var.readiness_path
    port           = var.port
  }

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = var.name
  })
}
