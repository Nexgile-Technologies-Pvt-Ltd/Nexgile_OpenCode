# Contract outputs of the otel-collector module. Every provider implementation
# keeps this file byte for byte and defines local.outputs with these keys.

output "namespace" {
  description = "The collector's namespace, where the deploy applies its configuration, DaemonSet, Service and NetworkPolicy (cluster's deployer_namespaces must list it)."
  value       = local.outputs.namespace
}

output "service_account" {
  description = "The collector pods' service account: it may list and watch pods (the Prometheus receiver finds the platform-api pods on its node) and has the workload identity."
  value       = local.outputs.service_account
}

output "identity" {
  description = "The collector's workload identity (on AWS its Pod Identity role's ARN): the secrets module's readers name it for the three secrets."
  value       = local.outputs.identity
}

output "otlp_host" {
  description = "Where platform-api and the runners send OTLP over HTTP inside the cluster (runner-hosts' otlp_collector address)."
  value       = local.outputs.otlp_host
}

output "otlp_port" {
  description = "OTLP over HTTP's port on otlp_host."
  value       = local.outputs.otlp_port
}

output "otlp_endpoint" {
  description = "http://<otlp_host>:<otlp_port>: platform-api's OTEL_EXPORTER_OTLP_ENDPOINT and RUNNER_OTLP_ENDPOINT."
  value       = local.outputs.otlp_endpoint
}

output "tags" {
  description = "Tags every resource of this module carries."
  value       = local.tags
}
