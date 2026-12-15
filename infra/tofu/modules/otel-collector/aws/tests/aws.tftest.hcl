# Tests of the AWS otel-collector folder (OPS-04 step 2) on mocked aws and
# kubernetes providers: no account. The default variables are staging's.

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_data "aws_secretsmanager_secret" {
    defaults = {
      kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/11111111-1111-1111-1111-111111111111"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-otel-collector"
    }
  }
}

mock_provider "kubernetes" {}

variables {
  env        = "staging"
  cluster_id = "nexgile-staging"
  secret_refs = {
    otlp_token        = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/GRAFANA_CLOUD_OTLP_TOKEN-AbCdEf"
    metrics_token     = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/PLATFORM_METRICS_TOKEN-AbCdEf"
    internal_tls_cert = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/INTERNAL_TLS_CERT-AbCdEf"
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_collector_identity_reads_its_three_secrets" {
  command = plan

  assert {
    condition     = aws_iam_role.this.name == "nexgile-staging-otel-collector" && aws_iam_role.this.tags["nexgile:service"] == "otel-collector"
    error_message = "The collector's role is nexgile-<env>-otel-collector, tagged with its service."
  }
  assert {
    condition     = aws_eks_pod_identity_association.this.cluster_name == "nexgile-staging" && aws_eks_pod_identity_association.this.namespace == "nexgile-observability" && aws_eks_pod_identity_association.this.service_account == "nexgile-otel-collector"
    error_message = "Pod Identity gives the role to the collector's service account, in its namespace only."
  }
  assert {
    condition     = toset(data.aws_iam_policy_document.secrets.statement[0].resources) == toset(values(var.secret_refs)) && toset(data.aws_iam_policy_document.secrets.statement[0].actions) == toset(["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"])
    error_message = "The role reads exactly its three secrets."
  }
  assert {
    condition     = toset(data.aws_iam_policy_document.secrets.statement[1].actions) == toset(["kms:Decrypt"]) && toset(flatten([for c in data.aws_iam_policy_document.secrets.statement[1].condition : c.values])) == toset(["secretsmanager.us-east-2.amazonaws.com"])
    error_message = "It decrypts them only through Secrets Manager."
  }
}

run "the_namespace_account_and_role_in_the_cluster" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].name == "nexgile-observability" && kubernetes_namespace_v1.this.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "privileged" && kubernetes_namespace_v1.this.metadata[0].labels["pod-security.kubernetes.io/warn"] == "restricted"
    error_message = "The namespace admits the collector's read-only hostPath and still warns past restricted."
  }
  assert {
    condition     = kubernetes_service_account_v1.this.metadata[0].labels["app.kubernetes.io/name"] == "nexgile-otel-collector"
    error_message = "The service account carries the collector's label."
  }
  assert {
    condition     = length(kubernetes_cluster_role_v1.this.rule) == 1 && toset(kubernetes_cluster_role_v1.this.rule[0].resources) == toset(["pods"]) && toset(kubernetes_cluster_role_v1.this.rule[0].verbs) == toset(["get", "list", "watch"]) && toset(kubernetes_cluster_role_v1.this.rule[0].api_groups) == toset([""])
    error_message = "The collector may read pods and nothing else."
  }
  assert {
    condition     = kubernetes_cluster_role_binding_v1.this.subject[0].name == "nexgile-otel-collector" && kubernetes_cluster_role_binding_v1.this.subject[0].namespace == "nexgile-observability" && kubernetes_cluster_role_binding_v1.this.role_ref[0].name == "nexgile-otel-collector"
    error_message = "The role is bound to the collector's service account only."
  }
}

run "the_secret_files_the_configuration_reads" {
  command = plan

  assert {
    condition = (
      kubernetes_manifest.secrets.manifest.metadata.name == "nexgile-otel-collector" &&
      kubernetes_manifest.secrets.manifest.metadata.namespace == "nexgile-observability" &&
      kubernetes_manifest.secrets.manifest.spec.provider == "aws" &&
      kubernetes_manifest.secrets.manifest.spec.parameters.usePodIdentity == "true" &&
      kubernetes_manifest.secrets.manifest.spec.parameters.region == "us-east-2" &&
      { for o in yamldecode(kubernetes_manifest.secrets.manifest.spec.parameters.objects) : o.objectAlias => o.objectName } == {
        "grafana-cloud-otlp-token" = var.secret_refs.otlp_token
        "platform-metrics-token"   = var.secret_refs.metrics_token
        "internal-tls-cert"        = var.secret_refs.internal_tls_cert
      }
    )
    error_message = "The SecretProviderClass mounts each secret by its ARN under the file name the configuration reads."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.identity == "arn:aws:iam::111111111111:role/nexgile-staging-otel-collector" && output.namespace == "nexgile-observability" && output.service_account == "nexgile-otel-collector"
    error_message = "The identity is the role's ARN (the secrets module's readers name it)."
  }
  assert {
    condition     = output.otlp_endpoint == "http://nexgile-otel-collector.nexgile-observability.svc.cluster.local:4318"
    error_message = "Senders reach the collector's Service on 4318."
  }
}

run "refuses_a_secret_outside_secrets_manager" {
  command = plan
  variables {
    secret_refs = {
      otlp_token        = "arn:aws:ssm:us-east-2:111111111111:parameter/x"
      metrics_token     = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/PLATFORM_METRICS_TOKEN-AbCdEf"
      internal_tls_cert = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/INTERNAL_TLS_CERT-AbCdEf"
    }
  }
  expect_failures = [aws_iam_role_policy.secrets]
}

run "first_apply_with_unknown_ids" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
