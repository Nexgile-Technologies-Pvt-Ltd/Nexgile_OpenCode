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
# runner-pod-security.yaml.tftpl restores every other "restricted" rule.
#
# With runtime.guest_user_namespaces (a microVM class whose guest kernel
# gives an unprivileged process no user namespace: AWS's Nitro Sandbox),
# RUN-09's runner starts with one privileged init container that sets the
# pod's own guest kernel, and runs without the runtime's seccomp profile.
# Both standards refuse that, and Pod Security takes no exemption by runtime
# class on a managed control plane. The namespace then enforces "privileged",
# warns and audits against "restricted", and the admission policy in
# runner-pod-security-guest.yaml.tftpl holds every pod to "restricted" and to
# "baseline" under it, but for that one init container, pinned, and the
# runner container's seccomp profile, in a pod of that runtime class alone.
#
# The policy and its binding exist before the namespace does, so no pod is
# ever admitted on the namespace's weaker level alone.

locals {
  pod_security_policy = "nexgile-runner-pod-security"
  pod_security_labels = var.runtime.user_namespaces ? {
    "pod-security.kubernetes.io/enforce" = "baseline"
    "pod-security.kubernetes.io/warn"    = "restricted"
    "pod-security.kubernetes.io/audit"   = "restricted"
    } : var.runtime.guest_user_namespaces ? {
    "pod-security.kubernetes.io/enforce" = "privileged"
    "pod-security.kubernetes.io/warn"    = "restricted"
    "pod-security.kubernetes.io/audit"   = "restricted"
    } : {
    "pod-security.kubernetes.io/enforce" = "restricted"
  }
  # One of the two templates, as text: their documents differ in shape.
  pod_security_policy_yaml = var.runtime.guest_user_namespaces ? templatefile("${path.module}/runner-pod-security-guest.yaml.tftpl", {
    policy           = local.pod_security_policy
    namespace        = var.namespace
    runtime_class    = var.runtime.runtime_class
    image_repository = var.image_repository
    }) : templatefile("${path.module}/runner-pod-security.yaml.tftpl", {
    policy    = local.pod_security_policy
    namespace = var.namespace
  })
}

resource "kubernetes_manifest" "pod_security_policy" {
  count    = var.runtime.user_namespaces || var.runtime.guest_user_namespaces ? 1 : 0
  manifest = yamldecode(local.pod_security_policy_yaml)
}

resource "kubernetes_manifest" "pod_security_policy_binding" {
  count = var.runtime.user_namespaces || var.runtime.guest_user_namespaces ? 1 : 0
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
