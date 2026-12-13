# One-off tasks of the service's image (OPS-02 step 8): OPS-13 and OPS-16's
# `bun run admin`, OPS-10's launch status. The members of each task_commands
# group (the access module's: operators and the launch-status role) may start
# a Job in the service's namespace, watch it and read its log, and nothing
# else there; task-policy.yaml.tftpl admits such a Job only as the service's
# own pod with one of the group's commands. A task's pod takes no connection.
# Provider-neutral: every cloud's api-service folder keeps this file and the
# template byte for byte.

locals {
  task_label  = "nexgile-${var.name}-task"
  task_policy = "nexgile-${var.name}-tasks"
  tasks       = length(var.task_commands) > 0

  # Pod and container fields a task must have exactly as the service's pod
  # has them (absent where it has none): who it runs as, where, with what
  # environment, secrets and limits. Every field of Kubernetes 1.37's PodSpec
  # (the clusters' kubernetes_version) but containers (below), restartPolicy
  # and activeDeadlineSeconds (the Job's own) and topologySpreadConstraints
  # (which select the service's pods; a task drops them); every Container
  # field but command and args (task_commands'). The policy reads both pods
  # untyped, so a name the cluster's API does not have is never set and checks
  # nothing, and a field it has that is not here goes unchecked:
  # scripts/__tests__/task-policy.test.ts compares these lists with the API
  # server's own, so a new Kubernetes version updates them first.
  task_pod_fields = [
    "serviceAccountName", "serviceAccount", "automountServiceAccountToken", "securityContext", "nodeSelector", "tolerations",
    "affinity", "volumes", "enableServiceLinks", "hostNetwork", "hostPID", "hostIPC", "hostUsers", "shareProcessNamespace",
    "runtimeClassName", "priorityClassName", "priority", "preemptionPolicy", "overhead", "imagePullSecrets", "dnsPolicy",
    "dnsConfig", "hostAliases", "nodeName", "schedulerName", "os", "readinessGates", "resourceClaims", "resources",
    "schedulingGates", "hostname", "hostnameOverride", "subdomain", "setHostnameAsFQDN", "terminationGracePeriodSeconds",
    "initContainers", "ephemeralContainers", "schedulingGroup", "evictionResponders",
  ]
  task_container_fields = [
    "name", "image", "imagePullPolicy", "env", "envFrom", "volumeMounts", "volumeDevices", "securityContext", "resources",
    "resizePolicy", "workingDir", "terminationMessagePath", "terminationMessagePolicy", "stdin", "stdinOnce", "tty",
  ]
  # Each of these could run something besides the command, or take traffic.
  task_container_absent = ["lifecycle", "livenessProbe", "readinessProbe", "startupProbe", "ports", "restartPolicy", "restartPolicyRules"]
}

resource "kubernetes_role_v1" "tasks" {
  count = local.tasks ? 1 : 0
  metadata {
    name      = "${var.name}-tasks"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels
  }
  rule {
    api_groups = ["batch"]
    resources  = ["jobs"]
    verbs      = ["create", "get", "list", "watch", "delete"]
  }
  rule {
    api_groups = [""]
    resources  = ["pods"]
    verbs      = ["get", "list", "watch"]
  }
  rule {
    api_groups = [""]
    resources  = ["pods/log"]
    verbs      = ["get"]
  }
  # A task is built from the service's own Deployment (infra/deploy/task.ts).
  rule {
    api_groups     = ["apps"]
    resources      = ["deployments"]
    resource_names = [var.name]
    verbs          = ["get"]
  }
}

resource "kubernetes_role_binding_v1" "tasks" {
  count = local.tasks ? 1 : 0
  metadata {
    name      = "${var.name}-tasks"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.tasks[0].metadata[0].name
  }
  dynamic "subject" {
    for_each = sort(keys(var.task_commands))
    content {
      api_group = "rbac.authorization.k8s.io"
      kind      = "Group"
      name      = subject.value
    }
  }
  # Never a moment when the group may create Jobs the policy does not check.
  depends_on = [kubernetes_manifest.task_policy_binding]
}

resource "kubernetes_manifest" "task_policy" {
  count = local.tasks ? 1 : 0
  manifest = yamldecode(templatefile("${path.module}/task-policy.yaml.tftpl", {
    policy           = local.task_policy
    namespace        = local.namespace
    deployment       = var.name
    task_label       = local.task_label
    groups           = jsonencode(sort(keys(var.task_commands)))
    with_args        = jsonencode({ for g, cs in var.task_commands : g => [for c in cs : c.command if c.args] })
    without_args     = jsonencode({ for g, cs in var.task_commands : g => [for c in cs : c.command if !c.args] })
    pod_fields       = local.task_pod_fields
    container_fields = local.task_container_fields
    container_absent = local.task_container_absent
  }))
}

resource "kubernetes_manifest" "task_policy_binding" {
  count = local.tasks ? 1 : 0
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicyBinding"
    metadata   = { name = local.task_policy }
    spec = {
      policyName        = local.task_policy
      validationActions = ["Deny"]
      paramRef = {
        name                    = var.name
        namespace               = local.namespace
        parameterNotFoundAction = "Deny"
      }
      matchResources = {
        namespaceSelector = { matchLabels = { "kubernetes.io/metadata.name" = local.namespace } }
      }
    }
  }
  depends_on = [kubernetes_manifest.task_policy]
}

# A task's pod listens for nothing and takes no connection.
resource "kubernetes_network_policy_v1" "tasks" {
  count = local.tasks ? 1 : 0
  metadata {
    name      = "${var.name}-tasks"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    pod_selector {
      match_labels = { "app.kubernetes.io/name" = local.task_label }
    }
    policy_types = ["Ingress"]
  }
}
