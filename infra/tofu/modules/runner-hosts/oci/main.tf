# Oracle Cloud implementation of the runner-hosts module (OPS-17 step 2, D2):
# the runners' node pool on the environment's OKE cluster (cluster/oci).
#
# Oracle documents no sandboxed runtime for OKE, so each runner pod runs in a
# Kata Containers VM with its own kernel, which kata-deploy (the Kata project's
# chart, the only install it publishes) puts on the pool's hosts. Kata needs
# /dev/kvm, and Oracle documents nested virtualization for none of the VM
# shapes OKE runs, so the hosts are bare metal. OKE runs CRI-O, which
# kata-deploy supports.
#
# - The pool's hosts carry the contract's label (an OKE node label) and taint
#   (OKE node pools take none, so the kubelet registers it: Oracle's cloud-init
#   example for kubelet flags), so nothing else lands on them, and kata-deploy
#   runs only there. The RuntimeClass schedules runner pods onto hosts that
#   kata-deploy has finished (katacontainers.io/kata-runtime=true).
# - VCN-native pod networking: pods take addresses in the runner subnets. Two
#   network security groups of the pool's own, for its hosts and pods, take
#   Oracle's flows for that networking against the cluster's groups. Calico
#   enforces NetworkPolicy for them (calico.tf).
# - The hosts pull the runner image and Calico's with a pull secret made from
#   a dedicated user's auth token (image-pulls.tf), as decided on #570.
# - Boot volumes and workspace volumes are encrypted with the data key
#   (cluster/oci's policies let Block Volume and node pools use it).

locals {
  # Empty without var.oci, so the cluster lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  tenancy     = try(var.oci.tenancy_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
}

data "oci_containerengine_clusters" "this" {
  compartment_id = local.compartment
  name           = var.cluster_id
  state          = ["ACTIVE"]

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
  }
}

locals {
  # cluster/oci's cluster_id is the cluster's name, nexgile-<env>.
  cluster = try(one(data.oci_containerengine_clusters.this.clusters), { id = "", vcn_id = "", kubernetes_version = "" })
}

# cluster/oci's three groups: the API endpoint, its nodes and its pods.
data "oci_core_network_security_groups" "cluster" {
  for_each       = toset(["api", "nodes", "pods"])
  compartment_id = local.compartment
  vcn_id         = local.cluster.vcn_id
  display_name   = "${var.cluster_id}-${each.key}"
}

data "oci_core_subnet" "runner" {
  count     = length(var.subnet_ids)
  subnet_id = var.subnet_ids[count.index]
}

data "oci_identity_availability_domains" "all" {
  compartment_id = local.tenancy
}

data "oci_containerengine_node_pool_option" "runners" {
  node_pool_option_id   = "all"
  compartment_id        = local.compartment
  node_pool_k8s_version = local.cluster.kubernetes_version
}

locals {
  # host_size as a bare-metal standard shape (2 vCPUs an OCPU), Oracle's sizes.
  shapes = {
    "128-vcpu-1024-gb" = "BM.Standard3.64"
    "256-vcpu-2048-gb" = "BM.Standard.E4.128"
    "384-vcpu-2304-gb" = "BM.Standard.E5.192"
  }
  shape = lookup(local.shapes, var.host_size, "")

  # Oracle's newest Oracle Linux image for the cluster's version, never a GPU
  # or Arm one (as for cluster/oci's system pool).
  image_pattern = "^Oracle-Linux-[0-9.]+-([0-9]{4}\\.[0-9]{2}\\.[0-9]{2}-[0-9]+)-OKE-${replace(trimprefix(local.cluster.kubernetes_version, "v"), ".", "\\.")}-[0-9]+$"
  images = {
    for s in data.oci_containerengine_node_pool_option.runners.sources :
    "${regex(local.image_pattern, s.source_name)[0]} ${s.source_name}" => s.image_id
    if s.source_type == "IMAGE" && can(regex(local.image_pattern, s.source_name))
  }
  image = length(local.images) > 0 ? local.images[reverse(sort(keys(local.images)))[0]] : ""

  label = local.runner_settings.host_pool_label
  pids  = max([for c in values(var.resource_classes) : c.pids]...)

  # Oracle's cloud-init example for kubelet flags: the contract's taint and
  # every pod's pids limit.
  user_data = <<-EOT
    #!/bin/bash
    curl --fail -H "Authorization: Bearer Oracle" -L0 http://169.254.169.254/opc/v2/instance/metadata/oke_init_script | base64 --decode >/var/run/oke-init.sh
    bash /var/run/oke-init.sh --kubelet-extra-args "--register-with-taints=${local.label.key}=${local.label.value}:NoSchedule --pod-max-pids=${local.pids}"
  EOT

  platform_namespace = "nexgile-platform-api"
  platform_labels    = { "app.kubernetes.io/name" = "nexgile-platform-api" }
  runner_labels      = { "app.kubernetes.io/name" = "nexgile-runner" }
  gateway_labels     = { "app.kubernetes.io/name" = "nexgile-egress-gateway" }

  # Runner pods have addresses in the runner subnets and the cluster's pods in
  # the private ones, both already in the contract's ranges; the gateway also
  # never reaches the cluster's services (cluster/oci's 10.96.0.0/16).
  gateway_denied = distinct(concat(
    [for c in local.network_rules.egress_denied_cidrs : c if !strcontains(c, ":")],
    ["10.96.0.0/16"],
  ))
}

# ── Network: the runners' security groups ──────────────────────────────────
# Two groups of the pool's own, for its hosts and its pods, with Oracle's
# flows for VCN-native pod networking against the cluster's three groups, as
# for the system pool. Out of the network, through the NAT gateway (the runner
# subnets' only route, network/oci): the hosts reach Oracle's services (OKE,
# the registry) on 443, and the pods the internet on 80 and 443, which the
# NetworkPolicy leaves to the egress gateway alone.
resource "oci_core_network_security_group" "runners" {
  for_each       = toset(["hosts", "pods"])
  compartment_id = local.compartment
  vcn_id         = local.cluster.vcn_id
  display_name   = "nexgile-${var.env}-runner-${each.key}"
  freeform_tags  = local.freeform
}

locals {
  groups = merge(
    { for g in ["api", "nodes", "pods"] : g => try(one([for n in data.oci_core_network_security_groups.cluster[g].network_security_groups : n.id]), "") },
    { hosts = oci_core_network_security_group.runners["hosts"].id, rpods = oci_core_network_security_group.runners["pods"].id },
  )
  # A flow is an egress rule on its source's group and an ingress rule on its
  # destination's ("any" has no group).
  flows = {
    hosts-api-6443  = { from = "hosts", to = "api", protocol = "tcp", port = 6443, why = "Runner kubelets to the API server" }
    hosts-api-12250 = { from = "hosts", to = "api", protocol = "tcp", port = 12250, why = "Runner hosts to the control plane" }
    rpods-api-6443  = { from = "rpods", to = "api", protocol = "tcp", port = 6443, why = "Runner pool's pods to the API server" }
    rpods-api-12250 = { from = "rpods", to = "api", protocol = "tcp", port = 12250, why = "Runner pool's pods to the control plane" }
    api-hosts-10250 = { from = "api", to = "hosts", protocol = "tcp", port = 10250, why = "API server to the runner kubelets" }
    api-rpods       = { from = "api", to = "rpods", protocol = "all", port = null, why = "API server to the runner pool's pods" }
    hosts-rpods     = { from = "hosts", to = "rpods", protocol = "all", port = null, why = "Runner hosts to their pods" }
    nodes-rpods     = { from = "nodes", to = "rpods", protocol = "all", port = null, why = "Cluster nodes to the runner pool's pods" }
    hosts-pods      = { from = "hosts", to = "pods", protocol = "all", port = null, why = "Runner hosts to the cluster's pods" }
    rpods-rpods     = { from = "rpods", to = "rpods", protocol = "all", port = null, why = "Between the runner pool's pods" }
    rpods-pods      = { from = "rpods", to = "pods", protocol = "all", port = null, why = "Runner pool's pods to the cluster's pods" }
    pods-rpods      = { from = "pods", to = "rpods", protocol = "all", port = null, why = "The cluster's pods to the runner pool's" }
    hosts-internet  = { from = "hosts", to = "any", protocol = "tcp", port = 443, why = "Runner hosts to Oracle's services through the NAT gateway" }
    rpods-http      = { from = "rpods", to = "any", protocol = "tcp", port = 80, why = "The egress gateway's allow-listed hosts (RUN-09) through the NAT gateway" }
    rpods-https     = { from = "rpods", to = "any", protocol = "tcp", port = 443, why = "The egress gateway's allow-listed hosts (RUN-09) through the NAT gateway" }
    hosts-api-mtu   = { from = "hosts", to = "api", protocol = "mtu", port = null, why = "Path MTU discovery" }
    api-hosts-mtu   = { from = "api", to = "hosts", protocol = "mtu", port = null, why = "Path MTU discovery" }
    any-hosts-mtu   = { from = "any", to = "hosts", protocol = "mtu", port = null, why = "Path MTU discovery" }
    hosts-any-mtu   = { from = "hosts", to = "any", protocol = "mtu", port = null, why = "Path MTU discovery" }
    rpods-any-mtu   = { from = "rpods", to = "any", protocol = "mtu", port = null, why = "Path MTU discovery" }
  }
  rules = merge(
    { for k, f in local.flows : "${k}-out" => merge(f, { group = f.from, direction = "EGRESS", peer = f.to }) if f.from != "any" },
    { for k, f in local.flows : "${k}-in" => merge(f, { group = f.to, direction = "INGRESS", peer = f.from }) if f.to != "any" },
  )
}

resource "oci_core_network_security_group_security_rule" "runners" {
  for_each                  = local.rules
  network_security_group_id = local.groups[each.value.group]
  direction                 = each.value.direction
  protocol                  = { tcp = "6", all = "all", mtu = "1" }[each.value.protocol]
  description               = each.value.why
  source_type               = each.value.direction == "INGRESS" ? (each.value.peer == "any" ? "CIDR_BLOCK" : "NETWORK_SECURITY_GROUP") : null
  source                    = each.value.direction == "INGRESS" ? (each.value.peer == "any" ? "0.0.0.0/0" : local.groups[each.value.peer]) : null
  destination_type          = each.value.direction == "EGRESS" ? (each.value.peer == "any" ? "CIDR_BLOCK" : "NETWORK_SECURITY_GROUP") : null
  destination               = each.value.direction == "EGRESS" ? (each.value.peer == "any" ? "0.0.0.0/0" : local.groups[each.value.peer]) : null

  dynamic "tcp_options" {
    for_each = each.value.protocol == "tcp" ? [each.value.port] : []
    content {
      destination_port_range {
        min = tcp_options.value
        max = tcp_options.value
      }
    }
  }

  dynamic "icmp_options" {
    for_each = each.value.protocol == "mtu" ? [1] : []
    content {
      type = 3
      code = 4
    }
  }
}

# ── The node pool ───────────────────────────────────────────────────────────

resource "oci_containerengine_node_pool" "runners" {
  cluster_id         = local.cluster.id
  compartment_id     = local.compartment
  name               = "runners"
  kubernetes_version = local.cluster.kubernetes_version
  node_shape         = local.shape
  # Instance metadata only through its v2 endpoints, and the kubelet's flags.
  node_metadata = {
    areLegacyImdsEndpointsDisabled = "true"
    user_data                      = base64encode(local.user_data)
  }
  freeform_tags = local.freeform

  node_source_details {
    source_type             = "IMAGE"
    image_id                = local.image
    boot_volume_size_in_gbs = 128
  }

  node_config_details {
    # OKE scales a pool only through its Cluster Autoscaler add-on, a cluster
    # setting (docs/cloud/runner-hosting.md); until then the pool keeps min_hosts.
    size       = var.min_hosts
    kms_key_id = var.kms_key_id
    # On bare metal Oracle turns in-transit encryption on where the shape has
    # it, and it cannot be set.
    is_pv_encryption_in_transit_enabled = false
    nsg_ids                             = [oci_core_network_security_group.runners["hosts"].id]
    freeform_tags                       = local.freeform

    # OCI subnets are regional: a host may start in any availability domain.
    dynamic "placement_configs" {
      for_each = data.oci_identity_availability_domains.all.availability_domains
      content {
        availability_domain = placement_configs.value.name
        subnet_id           = var.subnet_ids[placement_configs.key % length(var.subnet_ids)]
      }
    }

    node_pool_pod_network_option_details {
      cni_type          = "OCI_VCN_IP_NATIVE"
      pod_subnet_ids    = [var.subnet_ids[0]]
      pod_nsg_ids       = [oci_core_network_security_group.runners["pods"].id]
      max_pods_per_node = 110
    }
  }

  initial_node_labels {
    key   = local.label.key
    value = local.label.value
  }

  node_pool_cycling_details {
    is_node_cycling_enabled = true
    maximum_surge           = "1"
    maximum_unavailable     = "0"
  }

  depends_on = [oci_core_network_security_group_security_rule.runners]

  lifecycle {
    precondition {
      condition     = local.cluster.id != ""
      error_message = "No active OKE cluster named ${var.cluster_id} in the environment's compartment (cluster_id is cluster/oci's cluster_id)."
    }
    precondition {
      condition     = var.runtime.isolation == "microvm" && !var.runtime.user_namespaces
      error_message = "On Oracle Cloud, runners run in Kata Containers VMs: runtime = { isolation = \"microvm\", user_namespaces = false }, with runtime_class the RuntimeClass this module makes (#570)."
    }
    precondition {
      condition     = !var.runtime.guest_user_namespaces
      error_message = "On Oracle Cloud, runtime.guest_user_namespaces is not offered: the privileged init container it adds was tried in AWS's Nitro Sandbox alone (#437)."
    }
    precondition {
      condition     = local.shape != ""
      error_message = "On Oracle Cloud the hosts are bare metal (Kata needs /dev/kvm): host_size must be 128-vcpu-1024-gb (BM.Standard3.64), 256-vcpu-2048-gb (BM.Standard.E4.128) or 384-vcpu-2304-gb (BM.Standard.E5.192)."
    }
    precondition {
      condition     = can(regex("^[a-z0-9-]+\\.ocir\\.io/", var.image_repository))
      error_message = "On Oracle Cloud, image_repository is a repository of the environment's Container Registry, <region key>.ocir.io/<namespace>/<repository>."
    }
    precondition {
      condition     = alltrue([for s in data.oci_core_subnet.runner : s.vcn_id == local.cluster.vcn_id])
      error_message = "subnet_ids must be runner subnets of the cluster's network (one VCN)."
    }
    precondition {
      condition     = local.image != ""
      error_message = "OKE lists no Oracle Linux image for the cluster's Kubernetes version in this region."
    }
  }
}

# ── Kata Containers ─────────────────────────────────────────────────────────
# kata-deploy 4.4.0 (17 November 2026), chart and images pinned: the chart's
# manifest is sha256:5c186201390f72178614062166b7d72d6c6527a05d581730fdfbb6dc68d087b9
# on ghcr.io. A DaemonSet rather than the chart's default per-node Jobs, so a
# host the pool adds later gets Kata too. One shim, the chart's default
# (qemu-runtime-rs); this module makes the RuntimeClass itself.
locals {
  kata_shim = "qemu-runtime-rs"
  kata_values = {
    deploymentMode = "daemonset"
    image          = { reference = "quay.io/kata-containers/kata-deploy@sha256:f72fe199568540ced0bab9f593ba6a758afe0b46c4bb523938881df01d5fb873" }
    # The chart's helper image (cleanup and verification), latest of 15 November 2026.
    kubectlImage   = { reference = "quay.io/kata-containers/kubectl@sha256:a6b7c5f18b52096f0b60885e292484dfb72ec99a56184c02559c7bd9fcbea32f", tag = "" }
    nodeSelector   = { (local.label.key) = local.label.value }
    tolerations    = [{ key = local.label.key, operator = "Equal", value = local.label.value, effect = "NoSchedule" }]
    shims          = { disableAll = true, (local.kata_shim) = { enabled = true } }
    defaultShim    = { amd64 = local.kata_shim }
    runtimeClasses = { enabled = false }
  }
}

resource "helm_release" "kata" {
  name             = "kata-deploy"
  namespace        = "kube-system"
  repository       = "oci://ghcr.io/kata-containers/kata-deploy-charts"
  chart            = "kata-deploy"
  version          = "4.4.0"
  create_namespace = false
  wait             = true
  timeout          = 1200
  values           = [yamlencode(local.kata_values)]

  depends_on = [oci_containerengine_node_pool.runners]
}

# The class runner pods name: kata-deploy's handler for the shim, its overhead
# (the chart's figures for the shim), and only the pool's hosts where
# kata-deploy has finished. Made once Calico runs on every node (calico.tf):
# platform-api starts no runner without it.
resource "kubernetes_manifest" "runtime_class" {
  manifest = {
    apiVersion = "node.k8s.io/v1"
    kind       = "RuntimeClass"
    metadata   = { name = var.runtime.runtime_class }
    handler    = "kata-${local.kata_shim}"
    overhead   = { podFixed = { memory = "320Mi", cpu = "250m" } }
    scheduling = {
      nodeSelector = { (local.label.key) = local.label.value, "katacontainers.io/kata-runtime" = "true" }
      tolerations  = [{ key = local.label.key, operator = "Equal", value = local.label.value, effect = "NoSchedule" }]
    }
  }

  depends_on = [helm_release.kata, kubernetes_manifest.calico]
}

# ── Workspace volumes ───────────────────────────────────────────────────────
# Block Volume through OKE's CSI driver, with the data key. Bare-metal hosts
# attach block volumes by iSCSI only.

resource "kubernetes_storage_class_v1" "volumes" {
  metadata {
    name = "nexgile-runner-volumes"
  }
  storage_provisioner    = "blockvolume.csi.oraclecloud.com"
  reclaim_policy         = "Retain"
  volume_binding_mode    = "WaitForFirstConsumer"
  allow_volume_expansion = true
  parameters = {
    attachment-type = "iscsi"
    kms-key-id      = var.kms_key_id
  }
}

resource "kubernetes_manifest" "snapshot_class" {
  manifest = {
    apiVersion     = "snapshot.storage.k8s.io/v1"
    kind           = "VolumeSnapshotClass"
    metadata       = { name = "nexgile-runner-volumes" }
    driver         = "blockvolume.csi.oraclecloud.com"
    deletionPolicy = "Retain"
  }
}

# ── The runners' namespace and network policy ───────────────────────────────

# Its Pod Security level comes from pod-security.tf: "restricted", or
# "baseline" with the admission policy there where pods get user namespaces
# (runtime.guest_user_namespaces, its third level, is refused above).
resource "kubernetes_namespace_v1" "runners" {
  metadata {
    name   = var.namespace
    labels = merge(local.pod_security_labels, { "app.kubernetes.io/part-of" = "nexgile-cloud" })
  }
  depends_on = [kubernetes_manifest.pod_security_policy_binding]
}

# RUN-09's NetworkPolicy (infra/runner/security/pod-security.yaml) with the
# namespaces' real labels: in from platform-api only, out to the egress
# gateway, platform-api's internal listener and the collector only. No DNS: a
# cluster resolver forwards the names it does not hold, so a query would be a
# way out, and runner pods have none (kubernetes-host.ts gives them host
# entries for those three names instead). The gateway keeps the cluster's DNS.
resource "kubernetes_network_policy_v1" "runners" {
  metadata {
    name      = "nexgile-runner"
    namespace = kubernetes_namespace_v1.runners.metadata[0].name
  }
  spec {
    pod_selector {
      match_labels = local.runner_labels
    }
    policy_types = ["Ingress", "Egress"]

    ingress {
      from {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = local.platform_namespace }
        }
        pod_selector {
          match_labels = local.platform_labels
        }
      }
      dynamic "ports" {
        for_each = [var.rpc_port, var.health_port]
        content {
          protocol = "TCP"
          port     = ports.value
        }
      }
    }

    egress {
      to {
        pod_selector {
          match_labels = local.gateway_labels
        }
      }
      ports {
        protocol = "TCP"
        port     = var.egress.gateway_port
      }
    }

    egress {
      to {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = local.platform_namespace }
        }
        pod_selector {
          match_labels = local.platform_labels
        }
      }
      ports {
        protocol = "TCP"
        port     = var.platform_internal.port
      }
    }

    dynamic "egress" {
      for_each = var.otlp_collector == null ? [] : [var.otlp_collector]
      content {
        to {
          namespace_selector {}
          pod_selector {
            match_labels = { "app.kubernetes.io/name" = "nexgile-otel-collector" }
          }
        }
        ports {
          protocol = "TCP"
          port     = egress.value.port
        }
      }
    }
  }
}

# The egress gateway (RUN-09): out to the internet on 80 and 443 except every
# denied range (the contract's egress_denied_cidrs: link-local and metadata, the
# platform's subnets, other runners, and on Oracle Cloud the cluster's
# services), and the cluster's DNS. In: no rule here, so every gateway is
# closed to ingress. NetworkPolicies add up, so a rule letting runners in here
# would let every runner into every workspace's gateway; platform-api's
# kubernetes binding instead creates one policy per workspace
# (`<claim>-egress`, kubernetes-host.ts) that lets only that workspace's
# runners reach its gateways on the gateway port.
resource "kubernetes_network_policy_v1" "gateway" {
  metadata {
    name      = "nexgile-egress-gateway"
    namespace = kubernetes_namespace_v1.runners.metadata[0].name
  }
  spec {
    pod_selector {
      match_labels = local.gateway_labels
    }
    policy_types = ["Ingress", "Egress"]

    egress {
      to {
        # Reason: the gateway reaches RUN-09's allow-listed hosts on 80 and 443, outside
        # every denied range. Owner: dev170. Exception row: 1.
        #trivy:ignore:KUBE-0002:exp:2027-03-09
        ip_block {
          cidr   = "0.0.0.0/0"
          except = local.gateway_denied
        }
      }
      ports {
        protocol = "TCP"
        port     = "80"
      }
      ports {
        protocol = "TCP"
        port     = "443"
      }
    }

    egress {
      to {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = "kube-system" }
        }
        pod_selector {
          match_labels = { "k8s-app" = "kube-dns" }
        }
      }
      ports {
        protocol = "UDP"
        port     = "53"
      }
      ports {
        protocol = "TCP"
        port     = "53"
      }
    }
  }
}

locals {
  outputs = {
    host_pool_id       = oci_containerengine_node_pool.runners.id
    runtime_class_name = kubernetes_manifest.runtime_class.manifest.metadata.name
    # The group of the user whose auth token the hosts pull the runner image
    # with (image-pulls.tf): it may read the environment's repositories only.
    runner_identity      = oci_identity_group.image_pull.id
    volume_storage_class = kubernetes_storage_class_v1.volumes.metadata[0].name
  }
}
