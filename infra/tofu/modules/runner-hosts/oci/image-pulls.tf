# ── Image pulls (OPS-17 step 2, decided on #570) ────────────────────────────
# OKE's nodes pull the runner image (runner and egress gateway pods) and
# Calico's images (calico.tf) from the environment's Container Registry with
# the one credential Oracle documents for a private repository: a pull secret
# made from a user's auth token ("Pulling Images from Registry during
# Deployment"). The user is a dedicated one, whose group may read the
# environment's repositories and nothing else.
#
# A token OpenTofu made would sit in state, so, as for object-storage's key,
# this folder makes the group, its right, the Vault entry (its name only, with
# the placeholder "unset") and the references to the Secret; a person makes the
# user and its auth token, sets the entry's value and writes the Secret into the
# runners' namespace and kube-system (docs/cloud/infrastructure.md, "One-time
# steps by cloud"). The kubelet uses the Secret to pull; no runner sees it.

locals {
  image_pull = {
    # The group, and the user a person makes and adds to it.
    name = "nexgile-${var.env}-image-pull"
    # The Vault entry that keeps that user's auth token (secrets/oci's naming).
    entry = "nexgile-${var.env}-OKE_IMAGE_PULL_TOKEN"
    # The kubernetes.io/dockerconfigjson Secret, in the runners' namespace and
    # in kube-system.
    secret = "nexgile-image-pull"
  }
}

resource "oci_identity_group" "image_pull" {
  compartment_id = local.tenancy
  name           = local.image_pull.name
  description    = "nexgile ${var.env}: the user whose auth token OKE's nodes pull the runner's and Calico's images with (OPS-17 runner-hosts)."
  freeform_tags  = local.freeform
}

# read repos lists and pulls images, and nothing else (no push, no delete), in
# the environment's compartment, which holds its repositories (registry/oci)
# and no other environment's.
resource "oci_identity_policy" "image_pull" {
  compartment_id = local.compartment
  name           = local.image_pull.name
  description    = "nexgile ${var.env}: the image-pull user reads the environment's repositories and nothing else (OPS-17 runner-hosts)."
  freeform_tags  = local.freeform
  statements     = ["Allow group id ${oci_identity_group.image_pull.id} to read repos in compartment id ${local.compartment}"]
}

# The environment's vault (the kms module's, found by name as secrets/oci finds
# it); only an active one, so a vault waiting for its deletion window is not
# taken for it.
data "oci_kms_vaults" "env" {
  compartment_id = local.compartment
  filter {
    name   = "display_name"
    values = ["nexgile-${var.env}"]
  }
  filter {
    name   = "state"
    values = ["ACTIVE"]
  }
}

# OCI has no empty secret: it starts as "unset" (not a value, so nothing secret
# reaches state), a person adds the token as a new version, and OpenTofu leaves
# it alone. No workload reads it: only the person who writes the Secret, and
# break-glass.
resource "oci_vault_secret" "image_pull" {
  compartment_id = local.compartment
  vault_id       = try(one(data.oci_kms_vaults.env.vaults).id, "")
  key_id         = var.kms_key_id
  secret_name    = local.image_pull.entry
  description    = "OKE image pulls: the auth token of ${local.image_pull.name}, set by a person (docs/cloud/infrastructure.md)."
  freeform_tags  = local.freeform

  secret_content {
    content_type = "BASE64"
    content      = base64encode("unset")
    stage        = "CURRENT"
  }

  lifecycle {
    ignore_changes = [secret_content]
    precondition {
      condition     = length(data.oci_kms_vaults.env.vaults) == 1
      error_message = "No active vault named nexgile-${var.env} in the environment's compartment (the kms module's)."
    }
  }
}

# Runner and egress gateway pods run as their namespace's default service
# account (kubernetes-host.ts names none), so the API server adds its pull
# secret to each of them. Still no token: the pods say so too.
resource "kubernetes_default_service_account_v1" "runners" {
  metadata {
    namespace = kubernetes_namespace_v1.runners.metadata[0].name
  }
  image_pull_secret {
    name = local.image_pull.secret
  }
  automount_service_account_token = false
}

# platform-api writes and deletes Secrets in the runners' namespace (its Role,
# platform-access.tf) and creates pods there. This policy keeps the pull
# secret out of its reach: it never writes or deletes it, and no pod it
# creates reads it (image-pull-policy.yaml.tftpl).
resource "kubernetes_manifest" "image_pull_policy" {
  manifest = yamldecode(templatefile("${path.module}/image-pull-policy.yaml.tftpl", {
    policy    = "nexgile-image-pull-secret"
    user      = "system:serviceaccount:${local.platform_namespace}:${local.platform_service_account}"
    namespace = kubernetes_namespace_v1.runners.metadata[0].name
    secret    = local.image_pull.secret
  }))
}

resource "kubernetes_manifest" "image_pull_policy_binding" {
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicyBinding"
    metadata   = { name = "nexgile-image-pull-secret", labels = { "app.kubernetes.io/part-of" = "nexgile-cloud" } }
    spec = {
      policyName        = "nexgile-image-pull-secret"
      validationActions = ["Deny"]
    }
  }
  depends_on = [kubernetes_manifest.image_pull_policy]
}
