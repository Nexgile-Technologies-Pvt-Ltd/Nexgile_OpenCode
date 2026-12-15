# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation replaces this file with its resources.

locals {
  outputs = {
    namespace       = local.namespace
    service_account = local.name
    identity        = "stub-identity:nexgile-${var.env}-otel-collector"
    otlp_host       = local.otlp_host
    otlp_port       = local.otlp_port
    otlp_endpoint   = "http://${local.otlp_host}:${local.otlp_port}"
  }
}
