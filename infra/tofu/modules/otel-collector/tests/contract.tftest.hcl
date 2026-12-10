# Contract tests of the otel-collector module (OPS-04 step 2): no cloud
# account needed. The default variables are staging's collector.

variables {
  env        = "staging"
  cluster_id = "nexgile-staging"
  secret_refs = {
    otlp_token        = "stub-secret:nexgile/staging/GRAFANA_CLOUD_OTLP_TOKEN"
    metrics_token     = "stub-secret:nexgile/staging/PLATFORM_METRICS_TOKEN"
    internal_tls_cert = "stub-secret:nexgile/staging/INTERNAL_TLS_CERT"
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "staging_collector" {
  command = plan

  assert {
    condition     = output.namespace == "nexgile-observability" && output.service_account == "nexgile-otel-collector"
    error_message = "The collector is nexgile-otel-collector in nexgile-observability (collector/kubernetes.ts applies its objects there)."
  }
  assert {
    condition     = output.otlp_endpoint == "http://nexgile-otel-collector.nexgile-observability.svc.cluster.local:4318" && output.otlp_host == "nexgile-otel-collector.nexgile-observability.svc.cluster.local" && output.otlp_port == 4318
    error_message = "Senders reach the collector's Service on OTLP/HTTP's 4318."
  }
  assert {
    condition     = output.identity != ""
    error_message = "Every output of the contract must be present."
  }
  assert {
    condition     = output.tags["nexgile:env"] == "staging" && output.tags["nexgile:service"] == "otel-collector" && output.tags["nexgile:owner"] == "platform"
    error_message = "The module tags its resources with the environment and the service, keeping the caller's."
  }
}

run "production_collector" {
  command = plan
  variables {
    env        = "production"
    cluster_id = "nexgile-production"
  }
  assert {
    condition     = output.tags["nexgile:env"] == "production"
    error_message = "The environment is production's."
  }
}

run "refuses_another_environment" {
  command = plan
  variables {
    env = "dev"
  }
  expect_failures = [var.env]
}

run "refuses_a_missing_secret" {
  command = plan
  variables {
    secret_refs = {
      otlp_token        = ""
      metrics_token     = "stub-secret:nexgile/staging/PLATFORM_METRICS_TOKEN"
      internal_tls_cert = "stub-secret:nexgile/staging/INTERNAL_TLS_CERT"
    }
  }
  expect_failures = [var.secret_refs]
}

run "refuses_tags_without_owner" {
  command = plan
  variables {
    tags = { "nexgile:cost-center" = "cloud" }
  }
  expect_failures = [var.tags]
}
