# Provider-neutral part of the otel-collector module. Every provider
# implementation keeps this file byte for byte. The names are the ones
# infra/observability/collector/kubernetes.ts applies the collector's objects
# with (its test reads this file).

locals {
  namespace = "nexgile-observability"
  name      = "nexgile-otel-collector"
  otlp_port = 4318
  otlp_host = "${local.name}.${local.namespace}.svc.cluster.local"
  # runner-hosts' egress rule selects the collector's pods by this label.
  labels = { "app.kubernetes.io/name" = local.name, "app.kubernetes.io/part-of" = "nexgile-cloud" }

  # The files the collector's configuration reads in
  # /etc/nexgile-otelcol/secrets/, by the secret each one holds.
  secret_files = {
    "grafana-cloud-otlp-token" = var.secret_refs.otlp_token
    "platform-metrics-token"   = var.secret_refs.metrics_token
    "internal-tls-cert"        = var.secret_refs.internal_tls_cert
  }

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "otel-collector"
  })
}
