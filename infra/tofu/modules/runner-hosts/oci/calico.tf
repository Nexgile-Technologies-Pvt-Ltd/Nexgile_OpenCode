# ── Calico, for NetworkPolicy (OPS-17 step 2, decided on #570) ─────────────
# OKE enforces NetworkPolicy for VCN-native pods only through Calico, and
# Oracle documents one way to install it: Calico's policy-only manifest,
# edited by hand. calico/calico-policy-only.yaml is that manifest for 3.33.0,
# the version Oracle tested on Kubernetes 1.37, with Oracle's edits and its
# images pinned by digest (its header lists them).
#
# The system nodes have no internet egress, so Calico's images come from the
# environment's registry, by the same digests: quay.io/calico/<image> is
# <registry>/calico-<image>, beside image_repository (repositories calico-node
# and calico-calico, which the environment's registry module lists; a person
# copies the images there, docs/cloud/runner-hosting.md). Its service
# accounts carry the pull secret (image-pulls.tf), in kube-system.
#
# Each document is one kubernetes_manifest. The RuntimeClass waits for Calico
# to run on every node, so no runner starts before its NetworkPolicy is
# enforced.

locals {
  # image_repository is <region key>.ocir.io/<namespace>/nexgile-<env>/<image>
  # (the node pool's precondition refuses anything else).
  registry = try(regex("^(.+)/[^/]+$", var.image_repository)[0], "")
  # The manifest with the environment's registry, and without what the API
  # server keeps or drops, which kubernetes_manifest would read as a change
  # after every apply: a status (one CRD comes with an empty one), and
  # "readOnly: false" on three of calico-node's mounts (false is the default,
  # which the API server leaves out).
  calico_text = replace(
    replace(file("${path.module}/calico/calico-policy-only.yaml"), "quay.io/calico/", "${local.registry}/calico-"),
    "\n              readOnly: false\n", "\n",
  )
  calico_documents = [
    for d in split("\n---\n", local.calico_text) :
    { for k, v in yamldecode(d) : k => v if k != "status" } if try(yamldecode(d), null) != null
  ]
  calico = merge(
    { for d in local.calico_documents : "${d.kind}/${try(d.metadata.namespace, "")}/${d.metadata.name}" => d if d.kind != "ServiceAccount" },
    { for d in local.calico_documents : "${d.kind}/${d.metadata.namespace}/${d.metadata.name}" => merge(d, { imagePullSecrets = [{ name = local.image_pull.secret }] }) if d.kind == "ServiceAccount" },
  )
  # The workloads the RuntimeClass waits for.
  calico_rollouts = ["DaemonSet/kube-system/calico-node", "Deployment/kube-system/calico-kube-controllers"]
}

resource "kubernetes_manifest" "calico" {
  for_each = local.calico
  manifest = each.value

  dynamic "wait" {
    for_each = contains(local.calico_rollouts, each.key) ? [1] : []
    content {
      rollout = true
    }
  }

  timeouts {
    create = "20m"
    update = "20m"
  }
}
