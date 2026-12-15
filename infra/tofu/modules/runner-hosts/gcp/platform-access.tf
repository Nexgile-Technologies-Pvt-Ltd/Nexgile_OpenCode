# What OPS-11's kubernetes runner provider needs in the cluster (M2,
# apps/platform-api/src/modules/runners/providers/kubernetes-host.ts and
# docs/cloud/runner-hosting.md): the headless Service that names each runner
# pod, the rights of platform-api's service account in the runners' namespace,
# and the admission policy that narrows its writes where RBAC cannot.
# platform-api is the only identity that creates pods there; the runners
# themselves have no service account token (runner_settings).

locals {
  # api-service's service account (its name, in its namespace).
  platform_service_account = "platform-api"
  # RUNNER_K8S_SERVICE: each runner pod's DNS name is
  # <runner>.<service>.<namespace>.svc.<cluster domain>, the name in its TLS
  # certificate.
  runner_service = "nexgile-runners"
  # The admission policy and its binding (runner-provider-policy.yaml.tftpl).
  provider_policy = "nexgile-runner-provider"
}

# Headless: no virtual address, only a DNS record per runner pod (its hostname
# and this subdomain). publish_not_ready_addresses gives the record as soon as
# the pod has an address, so a lookup during start is not cached as missing.
resource "kubernetes_service_v1" "runners" {
  metadata {
    name      = local.runner_service
    namespace = kubernetes_namespace_v1.runners.metadata[0].name
    labels    = { "app.kubernetes.io/part-of" = "nexgile-cloud" }
  }
  spec {
    cluster_ip                  = "None"
    selector                    = local.runner_labels
    publish_not_ready_addresses = true
    port {
      name        = "rpc"
      protocol    = "TCP"
      port        = var.rpc_port
      target_port = "rpc"
    }
    port {
      name        = "health"
      protocol    = "TCP"
      port        = var.health_port
      target_port = "health"
    }
  }
}

# The provider's verbs in the runners' namespace, and no others: no watch, no
# patch, no exec, no logs; Secrets are written and deleted but never read back.
resource "kubernetes_role_v1" "runner_provider" {
  metadata {
    name      = "nexgile-runner-provider"
    namespace = kubernetes_namespace_v1.runners.metadata[0].name
    labels    = { "app.kubernetes.io/part-of" = "nexgile-cloud" }
  }
  # Runner pods (sandboxes) and their egress gateway pods, and the immutable
  # ConfigMap that keeps a stopped sandbox's spec until it starts again or is
  # deleted.
  rule {
    api_groups = [""]
    resources  = ["pods", "configmaps"]
    verbs      = ["get", "list", "create", "delete"]
  }
  # Each sandbox's ClusterIP Service: its egress gateway's stable address,
  # which the runner pod's host entry for the gateway's name points at.
  rule {
    api_groups = [""]
    resources  = ["services"]
    verbs      = ["get", "create", "delete"]
  }
  # Each workspace's NetworkPolicy that lets only its runners into its egress
  # gateways (replaced with an update when outdated; the garbage collector
  # deletes it with the workspace's claim, which owns it). RBAC cannot name
  # them in advance, so the admission policy below admits only that shape and
  # never the module's own two policies.
  rule {
    api_groups = ["networking.k8s.io"]
    resources  = ["networkpolicies"]
    verbs      = ["get", "create", "update"]
  }
  # Each runner's bootstrap token and TLS key (created, replaced, deleted).
  rule {
    api_groups = [""]
    resources  = ["secrets"]
    verbs      = ["create", "update", "delete"]
  }
  # Workspace volumes (each read by name, never listed) and their snapshots.
  rule {
    api_groups = [""]
    resources  = ["persistentvolumeclaims"]
    verbs      = ["get", "create", "delete"]
  }
  rule {
    api_groups = ["snapshot.storage.k8s.io"]
    resources  = ["volumesnapshots"]
    verbs      = ["get", "list", "create", "delete"]
  }
}

resource "kubernetes_role_binding_v1" "runner_provider" {
  metadata {
    name      = "nexgile-runner-provider"
    namespace = kubernetes_namespace_v1.runners.metadata[0].name
    labels    = { "app.kubernetes.io/part-of" = "nexgile-cloud" }
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.runner_provider.metadata[0].name
  }
  subject {
    kind      = "ServiceAccount"
    name      = local.platform_service_account
    namespace = local.platform_namespace
  }
  # Never a moment when platform-api may write NetworkPolicies the admission
  # policy does not check.
  depends_on = [kubernetes_manifest.provider_policy_binding]
}

# The storage and snapshot classes retain the data (Retain): just before it
# deletes a workspace volume or snapshot, the provider sets the bound
# PersistentVolume's reclaim policy, or the VolumeSnapshotContent's deletion
# policy, to Delete, after checking it is bound to that claim or snapshot
# (RUNNER_K8S_RECLAIM=retain). Both are cluster-scoped, hence a ClusterRole,
# with get and patch only; RBAC cannot limit a patch to one field or to the
# objects bound in one namespace, so the admission policy below does.
resource "kubernetes_cluster_role_v1" "runner_volume_reclaim" {
  metadata {
    name   = "nexgile-runner-volume-reclaim"
    labels = { "app.kubernetes.io/part-of" = "nexgile-cloud" }
  }
  rule {
    api_groups = [""]
    resources  = ["persistentvolumes"]
    verbs      = ["get", "patch"]
  }
  rule {
    api_groups = ["snapshot.storage.k8s.io"]
    resources  = ["volumesnapshotcontents"]
    verbs      = ["get", "patch"]
  }
}

resource "kubernetes_cluster_role_binding_v1" "runner_volume_reclaim" {
  metadata {
    name   = "nexgile-runner-volume-reclaim"
    labels = { "app.kubernetes.io/part-of" = "nexgile-cloud" }
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "ClusterRole"
    name      = kubernetes_cluster_role_v1.runner_volume_reclaim.metadata[0].name
  }
  subject {
    kind      = "ServiceAccount"
    name      = local.platform_service_account
    namespace = local.platform_namespace
  }
  # Never a moment when platform-api may patch a volume the policy does not check.
  depends_on = [kubernetes_manifest.provider_policy_binding]
}

# What platform-api's service account may write where RBAC cannot narrow it
# (runner-provider-policy.yaml.tftpl): a reclaim or deletion policy set to
# Delete, and nothing else, on a volume or snapshot content bound in the
# runners' namespace; a workspace's `<claim>-egress` NetworkPolicy exactly as
# kubernetes-host.ts makes it; never the module's own NetworkPolicies above.
resource "kubernetes_manifest" "provider_policy" {
  manifest = yamldecode(templatefile("${path.module}/runner-provider-policy.yaml.tftpl", {
    policy         = local.provider_policy
    user           = "system:serviceaccount:${local.platform_namespace}:${local.platform_service_account}"
    namespace      = kubernetes_namespace_v1.runners.metadata[0].name
    gateway_port   = var.egress.gateway_port
    runner_policy  = kubernetes_network_policy_v1.runners.metadata[0].name
    gateway_policy = kubernetes_network_policy_v1.gateway.metadata[0].name
  }))
}

resource "kubernetes_manifest" "provider_policy_binding" {
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicyBinding"
    metadata   = { name = local.provider_policy, labels = { "app.kubernetes.io/part-of" = "nexgile-cloud" } }
    spec = {
      policyName        = local.provider_policy
      validationActions = ["Deny"]
    }
  }
  depends_on = [kubernetes_manifest.provider_policy]
}

# The runner pods' RuntimeClass, read by name: in staging and production the
# provider refuses to start runners on one whose handler is a plain container
# runtime (runc, crun), which shares the host's kernel (RUNNER_K8S_RUNTIME_CLASS).
resource "kubernetes_cluster_role_v1" "runner_runtime_class" {
  metadata {
    name   = "nexgile-runner-runtime-class"
    labels = { "app.kubernetes.io/part-of" = "nexgile-cloud" }
  }
  rule {
    api_groups     = ["node.k8s.io"]
    resources      = ["runtimeclasses"]
    resource_names = [var.runtime.runtime_class]
    verbs          = ["get"]
  }
}

resource "kubernetes_cluster_role_binding_v1" "runner_runtime_class" {
  metadata {
    name   = "nexgile-runner-runtime-class"
    labels = { "app.kubernetes.io/part-of" = "nexgile-cloud" }
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "ClusterRole"
    name      = kubernetes_cluster_role_v1.runner_runtime_class.metadata[0].name
  }
  subject {
    kind      = "ServiceAccount"
    name      = local.platform_service_account
    namespace = local.platform_namespace
  }
}
