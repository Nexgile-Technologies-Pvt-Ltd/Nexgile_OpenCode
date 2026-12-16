# Google Cloud implementation of the runner-hosts module (OPS-17 step 2, D2):
# the runners' node pool on the environment's GKE cluster. Each runner pod runs
# in GKE Sandbox's microVM class: a Kata Containers microVM per pod under Cloud
# Hypervisor, with its own guest kernel, on nodes with nested virtualization
# (GKE 1.37.0-gke.4713000 or later). GKE adds the class `microvm`, and the
# taint and label sandbox.gke.io/runtime=microvm to the pool's nodes. The pool
# has its own node identity, subnet, firewall rules and taint, so no other
# workload shares a host with a runner. Workspace volumes are Persistent Disks
# encrypted with the data key. The NetworkPolicy and the firewall rules render
# the contract's network_rules.

data "google_client_config" "current" {}

data "google_container_cluster" "this" {
  name     = var.cluster_id
  location = local.region
}

# The runner subnets and their pod ranges (network/gcp's runner-pods), which
# the cluster has attached (cluster/gcp's runner_subnet_ids).
data "google_compute_subnetwork" "runner" {
  count     = length(var.subnet_ids)
  self_link = var.subnet_ids[count.index]
}

locals {
  project   = data.google_client_config.current.project
  region    = data.google_client_config.current.region
  labels    = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
  pool_name = "runners"
  label     = local.runner_settings.host_pool_label

  # host_size as an N4 machine type, a series with nested virtualization:
  # highcpu (2 GB a vCPU), standard (4) or highmem (8).
  host         = regex("^([0-9]+)-vcpu-([0-9]+)-gb$", var.host_size)
  host_vcpus   = tonumber(local.host[0])
  host_gib     = tonumber(local.host[1])
  n4_families  = { 2 = "highcpu", 4 = "standard", 8 = "highmem" }
  n4_vcpus     = [2, 4, 8, 16, 32, 48, 64, 80]
  machine_type = format("n4-%s-%d", lookup(local.n4_families, floor(local.host_gib / local.host_vcpus), "standard"), local.host_vcpus)

  # A host runs at most this many pods (runners, their gateways and GKE's
  # agents); GKE gives each node twice as many pod addresses.
  max_pods_per_node = 32

  # The cluster's own pods and services (platform-api, kube-dns, the
  # collector), and the runners' pod ranges. The pool uses the first runner
  # subnet: a Google Cloud subnet spans the region's zones.
  cluster_pods     = data.google_container_cluster.this.cluster_ipv4_cidr
  cluster_services = data.google_container_cluster.this.services_ipv4_cidr
  control_plane    = one(data.google_container_cluster.this.private_cluster_config).private_endpoint
  runner_pod_cidrs = flatten([for s in data.google_compute_subnetwork.runner : [for r in s.secondary_ip_range : r.ip_cidr_range]])
  pod_range_name   = one([for r in data.google_compute_subnetwork.runner[0].secondary_ip_range : r.range_name])

  # Where platform-api's pods run (the api-service instance's namespace and
  # the label of RUN-09's pod-security.yaml).
  platform_namespace = "nexgile-platform-api"
  platform_labels    = { "app.kubernetes.io/name" = "nexgile-platform-api" }
  runner_labels      = { "app.kubernetes.io/name" = "nexgile-runner" }
  gateway_labels     = { "app.kubernetes.io/name" = "nexgile-egress-gateway" }

  # The registry repository runners pull from: <region>-docker.pkg.dev/<project>/<repository>/<image>.
  # (A path of another registry is refused by the identity's precondition.)
  repository = try(regex("^([a-z0-9-]+)-docker\\.pkg\\.dev/([^/]+)/([^/]+)", var.image_repository), ["", "", ""])

  # Refused to the egress gateway besides the contract's ranges: other runners'
  # pods and the cluster's own pods and services.
  gateway_denied = distinct(concat(
    [for c in local.network_rules.egress_denied_cidrs : c if !strcontains(c, ":")],
    local.runner_pod_cidrs, [local.cluster_pods, local.cluster_services],
  ))
}

# ── The hosts' identity ─────────────────────────────────────────────────────

# Write logs and metrics, pull the runner image, nothing else. A runner pod
# gets no Google credentials: no workload identity binding names it, and the
# GKE metadata server answers it with none.
resource "google_service_account" "runners" {
  account_id   = "nexgile-${var.env}-runners"
  display_name = "GKE runner hosts of nexgile-${var.env}"
  description  = "OPS-17: the runners' node pool; logs, metrics and the runner image only"

  lifecycle {
    precondition {
      condition     = var.runtime.isolation == "microvm" && var.runtime.runtime_class == "microvm" && !var.runtime.user_namespaces
      error_message = "On GCP, runners run in GKE Sandbox's microVM class: runtime = { isolation = \"microvm\", runtime_class = \"microvm\", user_namespaces = false }. Each pod has its own guest kernel; GKE does not document user namespaces for it (#570)."
    }
    precondition {
      condition     = !var.runtime.guest_user_namespaces
      error_message = "On GCP, runtime.guest_user_namespaces is not offered: the privileged init container it adds was tried in AWS's Nitro Sandbox alone (#437)."
    }
    precondition {
      condition     = contains(local.n4_vcpus, local.host_vcpus) && contains(keys(local.n4_families), tostring(floor(local.host_gib / local.host_vcpus))) && local.host_gib % local.host_vcpus == 0
      error_message = "On GCP, host_size must be an N4 machine (nested virtualization): 2, 4, 8, 16, 32, 48, 64 or 80 vCPUs with 2, 4 or 8 GB a vCPU, for example 8-vcpu-32-gb."
    }
    precondition {
      condition     = can(regex("^[a-z0-9-]+-docker\\.pkg\\.dev/[^/]+/[^/]+/", var.image_repository))
      error_message = "On GCP, image_repository is an Artifact Registry image path, <region>-docker.pkg.dev/<project>/<repository>/<image>."
    }
  }
}

resource "google_project_iam_member" "runners" {
  project = local.project
  role    = "roles/container.defaultNodeServiceAccount"
  member  = "serviceAccount:${google_service_account.runners.email}"
}

resource "google_artifact_registry_repository_iam_member" "runners" {
  project    = local.repository[1]
  location   = local.repository[0]
  repository = local.repository[2]
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.runners.email}"
}

# ── Network: the hosts' firewall rules ──────────────────────────────────────
# The network denies everything both ways (network/gcp). A rule that targets
# the runners' identity applies to their hosts and to every pod on them.

# Only the cluster's own pods reach a runner, on its RPC and health ports; the
# NetworkPolicy below narrows that to platform-api. GKE's own rules let the
# control plane reach the kubelet.
resource "google_compute_firewall" "from_platform" {
  name                    = "nexgile-${var.env}-runners-from-platform"
  network                 = data.google_compute_subnetwork.runner[0].network
  direction               = "INGRESS"
  priority                = 1000
  source_ranges           = [local.cluster_pods]
  target_service_accounts = [google_service_account.runners.email]
  allow {
    protocol = "tcp"
    ports    = [tostring(var.rpc_port), tostring(var.health_port)]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# A runner to its workspace's egress gateway, both on the pool.
resource "google_compute_firewall" "within_pool" {
  name                    = "nexgile-${var.env}-runners-to-gateway"
  network                 = data.google_compute_subnetwork.runner[0].network
  direction               = "INGRESS"
  priority                = 1000
  source_ranges           = local.runner_pod_cidrs
  target_service_accounts = [google_service_account.runners.email]
  allow {
    protocol = "tcp"
    ports    = [tostring(var.egress.gateway_port)]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# Inside the network: the control plane's private endpoint, the cluster's DNS,
# platform-api's internal listener and the collector, and the gateway on the
# pool. Google's APIs are reached through the network's own rule.
resource "google_compute_firewall" "to_cluster" {
  name                    = "nexgile-${var.env}-runners-to-cluster"
  network                 = data.google_compute_subnetwork.runner[0].network
  direction               = "EGRESS"
  priority                = 1000
  destination_ranges      = distinct(concat(["${local.control_plane}/32", local.cluster_pods, local.cluster_services], local.runner_pod_cidrs))
  target_service_accounts = [google_service_account.runners.email]
  allow {
    protocol = "tcp"
    ports = distinct(concat(
      ["443", "53", tostring(var.platform_internal.port), tostring(var.egress.gateway_port)],
      var.otlp_collector == null ? [] : [tostring(var.otlp_collector.port)],
    ))
  }
  allow {
    protocol = "udp"
    ports    = ["53"]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# Out through the NAT's fixed addresses on 80 and 443 only: the egress
# gateway's allow-listed hosts (RUN-09). Runner pods themselves reach only the
# gateway (NetworkPolicy); the hosts pull images through Google's APIs.
# Reason: the egress gateway reaches RUN-09's allow-list on 80 and 443 through
# Cloud NAT. Owner: dev170. Exception row: 1.
#trivy:ignore:GCP-0035:exp:2027-03-09
resource "google_compute_firewall" "internet" {
  name                    = "nexgile-${var.env}-runners-internet"
  network                 = data.google_compute_subnetwork.runner[0].network
  direction               = "EGRESS"
  priority                = 1001
  destination_ranges      = ["0.0.0.0/0"]
  target_service_accounts = [google_service_account.runners.email]
  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# ── The node pool ───────────────────────────────────────────────────────────

resource "google_container_node_pool" "runners" {
  name               = local.pool_name
  cluster            = var.cluster_id
  location           = local.region
  initial_node_count = 1
  max_pods_per_node  = local.max_pods_per_node

  # min_hosts to max_hosts across the region's zones; the autoscaler removes
  # only hosts it can empty, and a runner pod's own disruption budget (the
  # adapter's) keeps a running one in place.
  autoscaling {
    location_policy      = "BALANCED"
    total_min_node_count = var.min_hosts
    total_max_node_count = var.max_hosts
  }

  management {
    auto_repair  = true
    auto_upgrade = true
  }

  upgrade_settings {
    max_surge       = 1
    max_unavailable = 0
  }

  network_config {
    enable_private_nodes = true
    subnetwork           = data.google_compute_subnetwork.runner[0].self_link
    pod_range            = local.pod_range_name
  }

  node_config {
    machine_type      = local.machine_type
    image_type        = "COS_CONTAINERD"
    disk_type         = "hyperdisk-balanced"
    disk_size_gb      = 100
    boot_disk_kms_key = var.kms_key_id
    service_account   = google_service_account.runners.email
    oauth_scopes      = ["https://www.googleapis.com/auth/cloud-platform"]
    labels            = { (local.label.key) = local.label.value }
    resource_labels   = local.labels
    metadata          = { "disable-legacy-endpoints" = "true" }

    taint {
      key    = local.label.key
      value  = local.label.value
      effect = "NO_SCHEDULE"
    }

    # A microVM per pod (Kata Containers on Cloud Hypervisor), which needs
    # nested virtualization on the host.
    sandbox_config {
      type = "MICROVM"
    }

    advanced_machine_features {
      threads_per_core             = 2
      enable_nested_virtualization = true
    }

    shielded_instance_config {
      enable_secure_boot          = true
      enable_integrity_monitoring = true
    }

    # Pods get no credentials from the host: the GKE metadata server answers
    # only for a workload identity, and runners have none.
    workload_metadata_config {
      mode = "GKE_METADATA"
    }

    kubelet_config {
      insecure_kubelet_readonly_port_enabled = "FALSE"
      pod_pids_limit                         = max([for c in values(var.resource_classes) : c.pids]...)
    }
  }

  depends_on = [google_project_iam_member.runners]
}

# ── Workspace volumes ───────────────────────────────────────────────────────

resource "kubernetes_storage_class_v1" "volumes" {
  metadata {
    name = "nexgile-runner-volumes"
  }
  storage_provisioner    = "pd.csi.storage.gke.io"
  reclaim_policy         = "Retain"
  volume_binding_mode    = "WaitForFirstConsumer"
  allow_volume_expansion = true
  # Hyperdisk Balanced, which N4 hosts take (Google's Hyperdisk Balanced page).
  parameters = {
    type                        = "hyperdisk-balanced"
    disk-encryption-kms-key     = var.kms_key_id
    "csi.storage.k8s.io/fstype" = "ext4"
  }
}

resource "kubernetes_manifest" "snapshot_class" {
  manifest = {
    apiVersion     = "snapshot.storage.k8s.io/v1"
    kind           = "VolumeSnapshotClass"
    metadata       = { name = "nexgile-runner-volumes" }
    driver         = "pd.csi.storage.gke.io"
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

# Dataplane V2 enforces NetworkPolicy (cluster/gcp).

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
# platform's subnets, other runners, and on GCP the runners' and the cluster's
# pod and service ranges), and the cluster's DNS. In: no rule here, so every
# gateway is closed to ingress. NetworkPolicies add up, so a rule letting
# runners in here would let every runner into every workspace's gateway;
# platform-api's kubernetes binding instead creates one policy per workspace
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
    host_pool_id         = google_container_node_pool.runners.id
    runtime_class_name   = var.runtime.runtime_class
    runner_identity      = google_service_account.runners.email
    volume_storage_class = kubernetes_storage_class_v1.volumes.metadata[0].name
  }
}
