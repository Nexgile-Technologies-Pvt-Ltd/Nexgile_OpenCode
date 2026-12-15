# AWS implementation of the otel-collector module (OPS-04 step 2, D2): what the
# environment's collector needs beyond the deploy's rights. The deploy applies
# the rest in the namespace made here, with each release
# (infra/observability/apply.ts collector): the configuration, the DaemonSet,
# its Service and its NetworkPolicy. The collector runs as an EKS Pod Identity
# role that reads its three secrets as files through the Secrets Store CSI
# driver, never through a Kubernetes Secret.

data "aws_region" "current" {}

data "aws_secretsmanager_secret" "refs" {
  for_each = local.secret_files
  # An entry that is not a Secrets Manager ARN reads a placeholder, so the
  # provider's own check does not hide the policy's precondition, which fails
  # the plan with the reason.
  arn = can(regex("^arn:aws[a-z-]*:secretsmanager:", each.value)) ? each.value : "arn:aws:secretsmanager:us-east-1:000000000000:secret:refused"
}

locals {
  # The keys the secrets are encrypted with (the data key).
  secret_keys = distinct([for k, d in data.aws_secretsmanager_secret.refs : d.kms_key_id])
}

# ── Identity: EKS Pod Identity ──────────────────────────────────────────────

data "aws_iam_policy_document" "pod_identity_trust" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "this" {
  name               = "nexgile-${var.env}-otel-collector"
  assume_role_policy = data.aws_iam_policy_document.pod_identity_trust.json
  tags               = local.tags
}

# Its three secrets and the key they are encrypted with, through Secrets
# Manager only; secrets/aws lets the same role read them in each secret's
# resource policy (the environment names it in readers). Nothing else: the
# collector sends to Grafana Cloud with the token, not with this role.
data "aws_iam_policy_document" "secrets" {
  statement {
    sid       = "ReadItsSecrets"
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = values(local.secret_files)
  }
  statement {
    sid       = "DecryptItsSecrets"
    actions   = ["kms:Decrypt"]
    resources = local.secret_keys
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["secretsmanager.${data.aws_region.current.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "secrets" {
  name   = "nexgile-otel-collector-secrets"
  role   = aws_iam_role.this.name
  policy = data.aws_iam_policy_document.secrets.json

  lifecycle {
    precondition {
      condition     = alltrue([for v in values(local.secret_files) : can(regex("^arn:aws[a-z-]*:secretsmanager:", v))])
      error_message = "Every secret_refs entry must be a Secrets Manager ARN (the secrets module's secret_refs)."
    }
  }
}

resource "aws_eks_pod_identity_association" "this" {
  cluster_name    = var.cluster_id
  namespace       = kubernetes_namespace_v1.this.metadata[0].name
  service_account = kubernetes_service_account_v1.this.metadata[0].name
  role_arn        = aws_iam_role.this.arn
  tags            = local.tags
}

# ── In the cluster ──────────────────────────────────────────────────────────

# The collector reads the kubelet's log files on each node through a
# read-only hostPath, which the baseline and restricted levels refuse; warn
# and audit still report anything past restricted. Nothing but the collector
# runs here.
resource "kubernetes_namespace_v1" "this" {
  metadata {
    name = local.namespace
    labels = {
      "pod-security.kubernetes.io/enforce" = "privileged"
      "pod-security.kubernetes.io/warn"    = "restricted"
      "pod-security.kubernetes.io/audit"   = "restricted"
      "app.kubernetes.io/part-of"          = "nexgile-cloud"
    }
  }
}

resource "kubernetes_service_account_v1" "this" {
  metadata {
    name      = local.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels
  }
  automount_service_account_token = true
}

# The Prometheus receiver's pod discovery (the platform-api pods on the
# collector's own node): read pods, nothing else.
resource "kubernetes_cluster_role_v1" "this" {
  metadata {
    name   = local.name
    labels = local.labels
  }
  rule {
    api_groups = [""]
    resources  = ["pods"]
    verbs      = ["get", "list", "watch"]
  }
}

resource "kubernetes_cluster_role_binding_v1" "this" {
  metadata {
    name   = local.name
    labels = local.labels
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "ClusterRole"
    name      = kubernetes_cluster_role_v1.this.metadata[0].name
  }
  subject {
    kind      = "ServiceAccount"
    name      = kubernetes_service_account_v1.this.metadata[0].name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
}

# Each secret, by its ARN, as /etc/nexgile-otelcol/secrets/<file> (the
# DaemonSet mounts this class; Pod Identity's role reads them).
resource "kubernetes_manifest" "secrets" {
  manifest = {
    apiVersion = "secrets-store.csi.x-k8s.io/v1"
    kind       = "SecretProviderClass"
    metadata   = { name = local.name, namespace = kubernetes_namespace_v1.this.metadata[0].name }
    spec = {
      provider = "aws"
      parameters = {
        usePodIdentity = "true"
        region         = data.aws_region.current.region
        objects        = yamlencode([for file, ref in local.secret_files : { objectName = ref, objectType = "secretsmanager", objectAlias = file }])
      }
    }
  }
}

locals {
  outputs = {
    namespace       = kubernetes_namespace_v1.this.metadata[0].name
    service_account = kubernetes_service_account_v1.this.metadata[0].name
    identity        = aws_iam_role.this.arn
    otlp_host       = local.otlp_host
    otlp_port       = local.otlp_port
    otlp_endpoint   = "http://${local.otlp_host}:${local.otlp_port}"
  }
}
