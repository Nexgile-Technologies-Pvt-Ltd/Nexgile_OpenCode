# Provider-neutral part of the api-service module: the environment the
# service starts with and where secrets are mounted. Every provider
# implementation keeps this file byte for byte.

locals {
  # The internal listener's certificate and key are mounted like secrets, but
  # without <NAME>_FILE: platform-api reads PLATFORM_INTERNAL_TLS_CERT and
  # PLATFORM_INTERNAL_TLS_KEY as paths.
  internal_tls_refs = var.internal_tls == null ? {} : {
    INTERNAL_TLS_CERT = var.internal_tls.cert_ref
    INTERNAL_TLS_KEY  = var.internal_tls.key_ref
  }
  secret_mounts = merge(
    { for k, s in var.secret_refs : k => {
      ref  = s.ref
      as   = s.as
      path = s.as == "file" ? "/run/secrets/nexgile/${k}" : null
    } },
    { for k, ref in local.internal_tls_refs : k => { ref = ref, as = "file", path = "/run/secrets/nexgile/${k}" } },
  )

  # Plain settings plus <NAME>_FILE for every secret mounted as a file. The
  # values of secrets mounted as env are injected by the platform at start.
  # The listeners are the ports the module routes to, whatever env_vars says,
  # on the pod's own interfaces (D2: every cloud runs the service on
  # Kubernetes). The provider implementation's NetworkPolicy admits the
  # internal listener from internal_allowed_subnet_ids only, which is what
  # PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES asks for (PLT-15).
  environment = merge(
    var.env_vars,
    {
      # An installation for one customer (CTL-10) runs the product as production does.
      NEXGILE_ENV                            = startswith(var.env, "cust") ? "production" : var.env
      PLATFORM_HOST                          = "0.0.0.0"
      PLATFORM_PORT                          = tostring(var.port)
      PLATFORM_INTERNAL_HOST                 = "0.0.0.0"
      PLATFORM_INTERNAL_PORT                 = tostring(var.internal_port)
      PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES = "1"
    },
    { for k, s in var.secret_refs : "${k}_FILE" => "/run/secrets/nexgile/${k}" if s.as == "file" },
    var.internal_tls == null ? {} : {
      PLATFORM_INTERNAL_TLS_CERT = "/run/secrets/nexgile/INTERNAL_TLS_CERT"
      PLATFORM_INTERNAL_TLS_KEY  = "/run/secrets/nexgile/INTERNAL_TLS_KEY"
    },
  )

  # OPS-13 step 5: what the load balancer or WAF in front of a public service
  # refuses before a request reaches it. A provider implementation turns this
  # into its rate-based rule and body-size rule.
  edge = var.public ? {
    rate_limit = {
      key            = "client_ip"
      paths          = "/*"
      requests       = var.edge_rate_limit_per_minute
      window_seconds = 60
      status         = 429
      exempt_cidrs   = var.edge_allowed_cidrs
    }
    max_body = {
      bytes  = var.edge_max_body_mb * 1024 * 1024
      status = 413
    }
  } : null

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
