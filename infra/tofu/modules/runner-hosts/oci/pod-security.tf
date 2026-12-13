# The runners' namespace's Pod Security level (OPS-11 M2, #437; the same
# file in every cloud's folder: tofu-modules.test.ts checks the copies).
#
# Without pod user namespaces (runtime.user_namespaces false: the four
# clouds' microVM classes, where each pod has its own guest kernel) the
# namespace enforces the "restricted" standard and nothing more is needed.
#
# With them, RUN-09's runner runs with hostUsers: false and procMount:
# Unmasked, which "restricted" refuses at every Kubernetes version and
# "baseline" admits from 1.35. The namespace then enforces "baseline", warns
# and audits against "restricted", and the admission policy in
# runner-pod-security.yaml.tftpl restores every other "restricted" rule. The
# policy and its binding exist before the namespace does, so no pod is ever
# admitted on "baseline" alone.

locals {
  pod_security_policy = "nexgile-runner-pod-security"
  pod_security_labels = var.runtime.user_namespaces ? {
    "pod-security.kubernetes.io/enforce" = "baseline"
    "pod-security.kubernetes.io/warn"    = "restricted"
    "pod-security.kubernetes.io/audit"   = "restricted"
    } : {
    "pod-security.kubernetes.io/enforce" = "restricted"
  }
}

resource "kubernetes_manifest" "pod_security_policy" {
  count = var.runtime.user_namespaces ? 1 : 0
  manifest = yamldecode(templatefile("${path.module}/runner-pod-security.yaml.tftpl", {
    policy    = local.pod_security_policy
    namespace = var.namespace
  }))
}

resource "kubernetes_manifest" "pod_security_policy_binding" {
  count = var.runtime.user_namespaces ? 1 : 0
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicyBinding"
    metadata   = { name = local.pod_security_policy, labels = { "app.kubernetes.io/part-of" = "nexgile-cloud" } }
    spec = {
      policyName        = local.pod_security_policy
      validationActions = ["Deny"]
    }
  }
  depends_on = [kubernetes_manifest.pod_security_policy]
}
