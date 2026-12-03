# Google Cloud implementation of the cluster module (OPS-02 M2, D2): a regional
# GKE Standard cluster with private nodes, Dataplane V2 (which enforces
# NetworkPolicy), workload identity and the Secret Manager add-on. It has no
# default node pool, only a small system pool for GKE's own components, tainted
# so that nothing else runs there: api-service and runner-hosts add node pools
# with their own service accounts, so nothing shares a node with a runner or
# with platform-api. A Google Cloud subnet spans its region's zones, so the
# cluster's nodes are in the first private subnet and spread over the region.

data "google_client_config" "current" {}

data "google_project" "current" {}

data "google_compute_subnetwork" "private" {
  count     = length(var.subnet_ids)
  self_link = var.subnet_ids[count.index]
}

# The runner subnets and their pod ranges (network/gcp's runner-pods), which the
# cluster attaches so that runner-hosts' node pool may use them.
data "google_compute_subnetwork" "runner" {
  count     = length(var.runner_subnet_ids)
  self_link = var.runner_subnet_ids[count.index]
}

locals {
  project = data.google_client_config.current.project
  region  = data.google_client_config.current.region
  labels  = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }

  # Every log GKE can send, to Cloud Logging (the Admin Activity audit log is
  # always on), and the control plane's metrics.
  log_components     = ["SYSTEM_COMPONENTS", "APISERVER", "CONTROLLER_MANAGER", "SCHEDULER", "WORKLOADS"]
  monitor_components = ["SYSTEM_COMPONENTS", "APISERVER", "CONTROLLER_MANAGER", "SCHEDULER"]

  # GKE's own components (kube-dns, metrics-server, konnectivity) tolerate this
  # taint; workloads do not.
  system_taint = { key = "components.gke.io/gke-managed-components", value = "true", effect = "NO_SCHEDULE" }

  # An identity is an IAM member (user:, group:, serviceAccount:, principal:,
  # principalSet:) or a service account's email, as ci-access/gcp gives its
  # deploy identity.
  members = {
    for k, i in merge(
      { for n, id in var.admin_identities : "admin-${n}" => id },
      { for n, id in var.deployer_identities : "deployer-${n}" => id },
    ) : k => (can(regex("^[a-zA-Z]+:", i)) ? i : "serviceAccount:${i}")
  }
}

# The system nodes' own identity: write logs and metrics, nothing else. Pods get
# their rights through workload identity, never from the node.
resource "google_service_account" "node" {
  account_id   = "${local.cluster_name}-gke-node"
  display_name = "GKE system nodes of ${local.cluster_name}"
}

resource "google_project_iam_member" "node" {
  project = local.project
  role    = "roles/container.defaultNodeServiceAccount"
  member  = "serviceAccount:${google_service_account.node.email}"
}

# The data key: GKE's service agent encrypts Kubernetes Secrets with it, and
# Compute Engine's service agent the nodes' boot disks.
resource "google_kms_crypto_key_iam_member" "agents" {
  for_each      = { gke = "container-engine-robot", compute = "compute-system" }
  crypto_key_id = var.kms_key_id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:service-${data.google_project.current.number}@${each.value}.iam.gserviceaccount.com"
}

resource "google_container_cluster" "this" {
  name                        = local.cluster_name
  location                    = local.region
  network                     = data.google_compute_subnetwork.private[0].network
  subnetwork                  = var.subnet_ids[0]
  min_master_version          = var.kubernetes_version
  deletion_protection         = var.env == "production"
  networking_mode             = "VPC_NATIVE"
  datapath_provider           = "ADVANCED_DATAPATH"
  enable_legacy_abac          = false
  enable_shielded_nodes       = true
  enable_intranode_visibility = true
  resource_labels             = local.labels

  # No initial_node_count and no node_config: no default node pool (GKE
  # 1.36.4 or later).

  release_channel {
    channel = "REGULAR"
  }

  # GKE picks the pods' and services' ranges from the network's free space.
  # The runner subnets join as additional subnets, each with its own pod
  # ranges, so the runners' node pool and its pods live in them alone.
  ip_allocation_policy {
    cluster_ipv4_cidr_block  = "/17"
    services_ipv4_cidr_block = "/22"
    stack_type               = "IPV4"

    dynamic "additional_ip_ranges_config" {
      for_each = data.google_compute_subnetwork.runner
      content {
        subnetwork           = additional_ip_ranges_config.value.self_link
        pod_ipv4_range_names = [for r in additional_ip_ranges_config.value.secondary_ip_range : r.range_name]
      }
    }
  }

  private_cluster_config {
    enable_private_nodes    = true
    enable_private_endpoint = length(var.api_allowed_cidrs) == 0
    master_global_access_config {
      enabled = false
    }
  }

  # The DNS endpoint would answer from anywhere with IAM alone.
  control_plane_endpoints_config {
    dns_endpoint_config {
      allow_external_traffic = false
    }
    ip_endpoints_config {
      enabled = true
    }
  }

  master_authorized_networks_config {
    gcp_public_cidrs_access_enabled = false
    dynamic "cidr_blocks" {
      for_each = var.api_allowed_cidrs
      content {
        cidr_block   = cidr_blocks.value
        display_name = "api-allowed-${cidr_blocks.key}"
      }
    }
  }

  master_auth {
    client_certificate_config {
      issue_client_certificate = false
    }
  }

  workload_identity_config {
    workload_pool = "${local.project}.svc.id.goog"
  }

  database_encryption {
    state    = "ENCRYPTED"
    key_name = var.kms_key_id
  }

  # Mounts Secret Manager entries as files (api-service, through workload
  # identity), never as Kubernetes Secrets.
  secret_manager_config {
    enabled = true
  }

  addons_config {
    gce_persistent_disk_csi_driver_config {
      enabled = true
    }
    http_load_balancing {
      disabled = false
    }
    horizontal_pod_autoscaling {
      disabled = false
    }
    # Dataplane V2 enforces NetworkPolicy itself; this add-on is the older Calico.
    network_policy_config {
      disabled = true
    }
  }

  logging_config {
    enable_components = local.log_components
  }

  monitoring_config {
    enable_components = local.monitor_components
    managed_prometheus {
      enabled = true
    }
  }

  security_posture_config {
    mode = "BASIC"
  }

  lifecycle {
    precondition {
      condition     = alltrue([for i in concat(var.admin_identities, var.deployer_identities) : can(regex("^(user|group|serviceAccount|principal|principalSet):.+|^[a-z0-9-]+@[a-z0-9-]+\\.iam\\.gserviceaccount\\.com$", i))])
      error_message = "On Google Cloud, admin_identities and deployer_identities list IAM members (user:, group:, serviceAccount:, principal: or principalSet:) or service account emails."
    }
    precondition {
      condition     = can(regex("^projects/[^/]+/locations/[^/]+/keyRings/[^/]+/cryptoKeys/[^/]+$", var.kms_key_id))
      error_message = "On Google Cloud, kms_key_id is the data key's id (projects/<project>/locations/<region>/keyRings/<ring>/cryptoKeys/<key>, the kms module's key_ids[\"data\"])."
    }
  }

  depends_on = [google_kms_crypto_key_iam_member.agents]
}

resource "google_container_node_pool" "system" {
  name               = "system"
  cluster            = google_container_cluster.this.id
  location           = local.region
  initial_node_count = 1

  autoscaling {
    location_policy      = "BALANCED"
    total_min_node_count = var.env == "production" ? 2 : 1
    total_max_node_count = 4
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
  }

  node_config {
    machine_type      = "e2-standard-2"
    image_type        = "COS_CONTAINERD"
    disk_type         = "pd-balanced"
    disk_size_gb      = 50
    boot_disk_kms_key = var.kms_key_id
    service_account   = google_service_account.node.email
    oauth_scopes      = ["https://www.googleapis.com/auth/cloud-platform"]
    labels            = { "nexgile.com/host-pool" = "system" }
    resource_labels   = local.labels
    metadata          = { "disable-legacy-endpoints" = "true" }

    taint {
      key    = local.system_taint.key
      value  = local.system_taint.value
      effect = local.system_taint.effect
    }

    shielded_instance_config {
      enable_secure_boot          = true
      enable_integrity_monitoring = true
    }

    workload_metadata_config {
      mode = "GKE_METADATA"
    }

    kubelet_config {
      insecure_kubelet_readonly_port_enabled = "FALSE"
    }
  }

  depends_on = [google_project_iam_member.node]
}

# The network denies all egress (network/gcp). The system nodes reach the
# control plane's private endpoint and the other nodes in the private subnets,
# and the pods and services of the cluster; Google's APIs through the network's
# Private Service Connect endpoint.
resource "google_compute_firewall" "system_egress" {
  name                    = "${local.cluster_name}-gke-system-egress"
  network                 = google_container_cluster.this.network
  direction               = "EGRESS"
  priority                = 1000
  target_service_accounts = [google_service_account.node.email]
  destination_ranges = concat(
    [for s in data.google_compute_subnetwork.private : s.ip_cidr_range],
    # The ranges GKE chose (known after the cluster exists; the policy above
    # only gives their sizes).
    [google_container_cluster.this.cluster_ipv4_cidr, google_container_cluster.this.services_ipv4_cidr],
  )
  allow {
    protocol = "all"
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# Admins get the cluster; the deploy identity only the right to fetch its
# credentials. GKE cannot limit an IAM role to namespaces, so the deploy
# identity's rights in the services' namespaces are Kubernetes role bindings,
# which api-service makes together with each namespace.
resource "google_project_iam_member" "access" {
  for_each = local.members
  project  = local.project
  role     = startswith(each.key, "admin-") ? "roles/container.admin" : "roles/container.clusterViewer"
  member   = each.value
}

locals {
  outputs = {
    cluster_id     = google_container_cluster.this.name
    api_endpoint   = "https://${google_container_cluster.this.endpoint}"
    ca_certificate = google_container_cluster.this.master_auth[0].cluster_ca_certificate
  }
}
