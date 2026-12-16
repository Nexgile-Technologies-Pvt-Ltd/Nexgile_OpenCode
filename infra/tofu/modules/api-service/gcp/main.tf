# Google Cloud implementation of the api-service module (OPS-02 M2, D2): the
# service on the environment's GKE cluster, on a node pool of its own (its own
# node identity, firewall rules and taint), so it never shares a host with a
# runner or with another service. It runs as a Google service account through
# workload identity and reads its secrets as files through GKE's Secret
# Manager add-on, never through a Kubernetes Secret.
#
# A public service is a global backend service over the pods (standalone zonal
# NEGs, which GKE's NEG controller makes and keeps), with OPS-13's per-IP limit
# in a Cloud Armor policy of its own. It has no address on the internet: the
# CDN's load balancer routes the API's paths to it (cdn-static-site/gcp's
# api_load_balancer), so public_url only names it, and origin_host_name and
# certificate_id are not used here.
#
# The network denies everything both ways (network/gcp). Firewall rules on the
# pool's node identity open what the service needs, as AWS's security group
# does; the NetworkPolicy narrows what comes in.

data "google_client_config" "current" {}

data "google_project" "current" {}

data "google_container_cluster" "this" {
  name     = var.cluster_id
  location = local.region
}

data "google_compute_zones" "region" {
  region = local.region
  status = "UP"
}

# By position: on an environment's first apply the subnets do not exist yet.
data "google_compute_subnetwork" "internal_allowed" {
  for_each  = { for i, id in var.internal_allowed_subnet_ids : tostring(i) => id }
  self_link = each.value
}

locals {
  project    = data.google_client_config.current.project
  region     = data.google_client_config.current.region
  gcp_labels = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }

  namespace = "nexgile-${var.name}"
  name      = "nexgile-${var.env}-${var.name}"
  pool_name = "nexgile-${var.name}"
  # RUN-09's pod-security.yaml and runner-hosts select platform-api's pods by
  # this label.
  labels          = { "app.kubernetes.io/name" = "nexgile-${var.name}", "app.kubernetes.io/part-of" = "nexgile-cloud" }
  selector        = { "app.kubernetes.io/name" = "nexgile-${var.name}" }
  host_pool_label = { key = "nexgile.com/host-pool", value = var.name }

  # Service account ids take 6 to 30 characters: nx-<env>-<name>-<hash>, and
  # -n for the nodes'.
  short = "nx-${substr(var.env, 0, 4)}-${trimsuffix(substr(var.name, 0, 15), "-")}-${substr(sha1(var.name), 0, 4)}"

  identity_email = var.identity == null ? google_service_account.service[0].email : var.identity.id
  # Anything but a service account's email is refused by the nodes' identity's
  # precondition, which fails the plan; the placeholder only keeps the
  # provider's own checks from failing first, with a less helpful message.
  identity_ok   = var.identity == null || can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z0-9-]+\\.iam\\.gserviceaccount\\.com$", var.identity.id))
  identity_used = local.identity_ok ? local.identity_email : "refused@nexgile.invalid"
  # The namespace carries its workload identity's account id, which another
  # service's allowed_callers name (a label only cluster admins can set).
  identity_label   = "nexgile.com/workload-identity"
  identity_account = split("@", local.identity_used)[0]
  caller_accounts  = [for c in var.allowed_callers : try(regex("^serviceAccount:([a-z][a-z0-9-]{4,28}[a-z0-9])@", c)[0], "")]

  # Every mount, by name: secret_refs and the internal listener's certificate
  # and key (the contract's secret_mounts). GKE's add-on mounts files only.
  file_secrets = { for k, m in local.secret_mounts : k => m.ref if m.as == "file" }
  env_secrets  = [for k, m in local.secret_mounts : k if m.as == "env"]

  # The cluster's own pods and services, and its control plane's private
  # endpoint. A Google Cloud subnet spans the region's zones; the cluster's
  # nodes, and this pool's, are in its subnet.
  cluster_pods     = data.google_container_cluster.this.cluster_ipv4_cidr
  cluster_services = data.google_container_cluster.this.services_ipv4_cidr
  control_plane    = one(data.google_container_cluster.this.private_cluster_config).private_endpoint
  network          = data.google_container_cluster.this.network
  cluster_subnet   = element(split("/", data.google_container_cluster.this.subnetwork), length(split("/", data.google_container_cluster.this.subnetwork)) - 1)
  private_names    = [for id in var.subnet_ids : element(split("/", id), length(split("/", id)) - 1)]
  # The runners' and the collector's addresses: their subnets and the pod
  # ranges they carry (runner pods take addresses in network/gcp's runner-pods).
  internal_cidrs = distinct(flatten([for i in range(length(var.internal_allowed_subnet_ids)) : concat(
    [data.google_compute_subnetwork.internal_allowed[tostring(i)].ip_cidr_range],
    [for r in data.google_compute_subnetwork.internal_allowed[tostring(i)].secondary_ip_range : r.ip_cidr_range],
  )]))
  # The same for the NetworkPolicy, in a shape the plan knows the length of
  # while the subnets do not exist yet: each subnet's range and up to four
  # pod ranges, repeating its range where it has fewer.
  internal_peers = flatten([for i in range(length(var.internal_allowed_subnet_ids)) : concat(
    [data.google_compute_subnetwork.internal_allowed[tostring(i)].ip_cidr_range],
    # try() of an unknown value has no type, which flatten() cannot take.
    [for j in range(4) : tostring(try(data.google_compute_subnetwork.internal_allowed[tostring(i)].secondary_ip_range[j].ip_cidr_range, data.google_compute_subnetwork.internal_allowed[tostring(i)].ip_cidr_range))],
  )])

  # Google's health checks and the global external Application Load
  # Balancer's proxies (Google's standalone NEG and Ingress pages).
  google_lb_ranges = ["130.211.0.0/22", "35.191.0.0/16"]

  # Cloud SQL's private address is in the peered range private services
  # access allocates, which this module cannot know before postgres/gcp
  # exists: PostgreSQL's port to the private ranges, from this pool only.
  private_ranges = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]
  database_port  = 5432
  # Amazon SES's SMTP endpoint (D9), with STARTTLS.
  smtp_port = 587

  # The registry repository the image is in: <region>-docker.pkg.dev/<project>/<repository>/...
  repository = try(regex("^([a-z0-9-]+)-docker\\.pkg\\.dev/([^/]+)/([^/@]+)/", var.image), ["", "", ""])

  # A node holds one instance with room for GKE's own agents: the smallest N4
  # standard machine (4 GB a vCPU) with a vCPU and 3 GB to spare.
  n4_vcpus     = [2, 4, 8, 16, 32, 48, 64, 80]
  node_vcpus   = [for n in local.n4_vcpus : n if n >= var.cpu + 1 && n * 4096 >= var.memory_mb + 3072][0]
  machine_type = "n4-standard-${local.node_vcpus}"

  # Standalone NEGs in every zone of the region need GKE 1.36.2-gke.3104000
  # or later (Google's standalone NEG page, "zones").
  gke_version = try(regex("^([0-9]+)\\.([0-9]+)\\.([0-9]+)-gke\\.([0-9]+)", data.google_container_cluster.this.master_version), ["0", "0", "0", "0"])
  gke_ordinal = format("%04d%04d%04d%012d", tonumber(local.gke_version[0]), tonumber(local.gke_version[1]), tonumber(local.gke_version[2]), tonumber(local.gke_version[3]))
  neg_minimum = format("%04d%04d%04d%012d", 1, 36, 2, 3104000)
  neg_name    = local.name
  zones       = sort(data.google_compute_zones.region.names)
  # neg-status lists every zone that has a NEG: wait for as many as the region
  # has.
  neg_ready = format("\"zones\":\\s*\\[\\s*\"[a-z0-9-]+\"(\\s*,\\s*\"[a-z0-9-]+\"){%d}\\s*\\]", length(local.zones) - 1)

  # Cloud Armor takes at most ten ranges per rule.
  exempt_chunks = local.edge == null ? [] : chunklist(local.edge.rate_limit.exempt_cidrs, 10)
}

# ── Identity: workload identity ─────────────────────────────────────────────

# A service account of the service's own when no other module made one
# (object-storage makes platform-api's, which may read and write its buckets).
resource "google_service_account" "service" {
  count        = var.identity == null ? 1 : 0
  account_id   = local.short
  display_name = "nexgile ${var.env}: ${var.name}"
  description  = "OPS-02: the ${var.name} service's workload identity"
}

# The service's Kubernetes service account acts as it, and as nothing else.
resource "google_service_account_iam_member" "workload_identity" {
  service_account_id = "projects/${local.project}/serviceAccounts/${local.identity_used}"
  role               = "roles/iam.workloadIdentityUser"
  member             = "serviceAccount:${local.project}.svc.id.goog[${local.namespace}/${var.name}]"
}

# Its own secrets, each on its own. Google's page for the add-on grants the
# Kubernetes service account itself; the pod's Google identity is the service
# account above. Both may read them, nothing else.
resource "google_secret_manager_secret_iam_member" "service" {
  for_each  = local.file_secrets
  project   = local.project
  secret_id = can(regex("^projects/[^/]+/secrets/[^/]+$", each.value)) ? each.value : "projects/${local.project}/secrets/refused"
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${local.identity_email}"
}

resource "google_secret_manager_secret_iam_member" "kubernetes" {
  for_each  = local.file_secrets
  project   = local.project
  secret_id = can(regex("^projects/[^/]+/secrets/[^/]+$", each.value)) ? each.value : "projects/${local.project}/secrets/refused"
  role      = "roles/secretmanager.secretAccessor"
  member    = "principal://iam.googleapis.com/projects/${data.google_project.current.number}/locations/global/workloadIdentityPools/${local.project}.svc.id.goog/subject/ns/${local.namespace}/sa/${var.name}"
}

# ── The hosts ───────────────────────────────────────────────────────────────

# Write logs and metrics and pull the image, nothing else.
resource "google_service_account" "nodes" {
  account_id   = "${local.short}-n"
  display_name = "nexgile ${var.env}: ${var.name}'s GKE nodes"
  description  = "OPS-02: ${var.name}'s node pool; logs, metrics and its image only"

  lifecycle {
    precondition {
      condition     = length(local.env_secrets) == 0
      error_message = "On Google Cloud, secrets are mounted as files: GKE's Secret Manager add-on cannot set environment variables. Set as = \"file\" for ${join(", ", local.env_secrets)}."
    }
    precondition {
      condition     = alltrue([for k, ref in local.file_secrets : can(regex("^projects/[^/]+/secrets/[^/]+$", ref))])
      error_message = "On Google Cloud, secret_refs and internal_tls are Secret Manager secrets, projects/<project>/secrets/<id> (the secrets module's secret_refs)."
    }
    precondition {
      condition     = local.repository[0] != ""
      error_message = "On Google Cloud, image is an Artifact Registry image, <region>-docker.pkg.dev/<project>/<repository>/<image>@sha256:<digest>."
    }
    precondition {
      condition     = local.identity_ok
      error_message = "On Google Cloud, identity is { id = a service account's email } (object-storage's platform_api_identity)."
    }
    precondition {
      condition     = var.public || alltrue([for a in local.caller_accounts : a != ""])
      error_message = "On Google Cloud, allowed_callers are another api-service's service_identity (serviceAccount:<email>)."
    }
    precondition {
      condition     = alltrue([for d in data.google_compute_subnetwork.internal_allowed : length(d.secondary_ip_range) <= 4])
      error_message = "Each of internal_allowed_subnet_ids has at most four pod ranges (the NetworkPolicy admits each subnet's range and up to four)."
    }
    precondition {
      condition     = contains(local.private_names, local.cluster_subnet)
      error_message = "subnet_ids must include the cluster's subnet (${local.cluster_subnet}): the service's nodes are in it."
    }
    precondition {
      condition     = !var.public || local.gke_ordinal >= local.neg_minimum
      error_message = "A public service's NEGs in every zone of the region need GKE 1.36.2-gke.3104000 or later; the cluster runs ${data.google_container_cluster.this.master_version}."
    }
  }
}

resource "google_project_iam_member" "nodes" {
  project = local.project
  role    = "roles/container.defaultNodeServiceAccount"
  member  = "serviceAccount:${google_service_account.nodes.email}"
}

resource "google_artifact_registry_repository_iam_member" "nodes" {
  project    = local.repository[1]
  location   = local.repository[0]
  repository = local.repository[2]
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.nodes.email}"
}

resource "google_container_node_pool" "service" {
  name               = local.pool_name
  cluster            = var.cluster_id
  location           = local.region
  initial_node_count = 1

  # As many hosts as instances, and one more for a rollout's new instance.
  autoscaling {
    location_policy      = "BALANCED"
    total_min_node_count = var.min_instances
    total_max_node_count = var.max_instances + 1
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
    machine_type    = local.machine_type
    image_type      = "COS_CONTAINERD"
    disk_type       = "hyperdisk-balanced"
    disk_size_gb    = 50
    service_account = google_service_account.nodes.email
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
    labels          = { (local.host_pool_label.key) = local.host_pool_label.value }
    resource_labels = local.gcp_labels
    metadata        = { "disable-legacy-endpoints" = "true" }

    taint {
      key    = local.host_pool_label.key
      value  = local.host_pool_label.value
      effect = "NO_SCHEDULE"
    }

    shielded_instance_config {
      enable_secure_boot          = true
      enable_integrity_monitoring = true
    }

    # Pods get Google credentials only through their workload identity.
    workload_metadata_config {
      mode = "GKE_METADATA"
    }

    kubelet_config {
      insecure_kubelet_readonly_port_enabled = "FALSE"
    }
  }

  depends_on = [google_project_iam_member.nodes]
}

# ── Network: the hosts' firewall rules ──────────────────────────────────────
# A rule that targets the nodes' identity applies to the hosts and to every
# pod on them: the service's own, and GKE's agents.

# A public service: Google's health checks and load balancer proxies, on the
# public listener only.
resource "google_compute_firewall" "load_balancer" {
  count                   = var.public ? 1 : 0
  name                    = "${local.name}-from-lb"
  network                 = local.network
  direction               = "INGRESS"
  priority                = 1000
  source_ranges           = local.google_lb_ranges
  target_service_accounts = [google_service_account.nodes.email]
  allow {
    protocol = "tcp"
    ports    = [tostring(var.port)]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# A service that is not public: the cluster's pods on the public listener;
# the NetworkPolicy narrows that to allowed_callers.
resource "google_compute_firewall" "from_cluster" {
  count                   = var.public ? 0 : 1
  name                    = "${local.name}-from-cluster"
  network                 = local.network
  direction               = "INGRESS"
  priority                = 1000
  source_ranges           = [local.cluster_pods]
  target_service_accounts = [google_service_account.nodes.email]
  allow {
    protocol = "tcp"
    ports    = [tostring(var.port)]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# The internal listener, from the runners' and the collector's subnets and pod
# ranges only.
resource "google_compute_firewall" "internal" {
  count                   = length(var.internal_allowed_subnet_ids) > 0 ? 1 : 0
  name                    = "${local.name}-internal"
  network                 = local.network
  direction               = "INGRESS"
  priority                = 1000
  source_ranges           = local.internal_cidrs
  target_service_accounts = [google_service_account.nodes.email]
  allow {
    protocol = "tcp"
    ports    = [tostring(var.internal_port)]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# Inside the network: the control plane's private endpoint (the runner
# provider calls the Kubernetes API), the cluster's pods and services (DNS,
# another service), and the runners and the collector. Google's APIs are
# reached through the network's own rule.
resource "google_compute_firewall" "to_cluster" {
  name                    = "${local.name}-to-cluster"
  network                 = local.network
  direction               = "EGRESS"
  priority                = 1000
  destination_ranges      = distinct(concat(["${local.control_plane}/32", local.cluster_pods, local.cluster_services], local.internal_cidrs))
  target_service_accounts = [google_service_account.nodes.email]
  allow {
    protocol = "tcp"
  }
  allow {
    protocol = "udp"
    ports    = ["53"]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

resource "google_compute_firewall" "database" {
  count                   = var.database_access ? 1 : 0
  name                    = "${local.name}-database"
  network                 = local.network
  direction               = "EGRESS"
  priority                = 1000
  destination_ranges      = local.private_ranges
  target_service_accounts = [google_service_account.nodes.email]
  allow {
    protocol = "tcp"
    ports    = [tostring(local.database_port)]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# Out through the NAT's fixed addresses: 443, and 587 for email.
# Reason: platform-api calls GitHub, the sign-in server, billing and the image
# registry and sends mail, through Cloud NAT. Owner: dev170. Exception row: 1.
#trivy:ignore:GCP-0035:exp:2027-03-09
resource "google_compute_firewall" "internet" {
  count                   = var.internet_egress ? 1 : 0
  name                    = "${local.name}-internet"
  network                 = local.network
  direction               = "EGRESS"
  priority                = 1001
  destination_ranges      = ["0.0.0.0/0"]
  target_service_accounts = [google_service_account.nodes.email]
  allow {
    protocol = "tcp"
    ports    = ["443", tostring(local.smtp_port)]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

# ── The service ─────────────────────────────────────────────────────────────

resource "kubernetes_namespace_v1" "this" {
  metadata {
    name = local.namespace
    labels = {
      "pod-security.kubernetes.io/enforce" = "restricted"
      "app.kubernetes.io/part-of"          = "nexgile-cloud"
      (local.identity_label)               = local.identity_account
    }
  }
}

# Its token lets OPS-11's runner provider call the Kubernetes API once
# runner-hosts grants it a Role in the runners' namespace; it has no other
# right in the cluster.
resource "kubernetes_service_account_v1" "this" {
  metadata {
    name        = var.name
    namespace   = kubernetes_namespace_v1.this.metadata[0].name
    labels      = local.labels
    annotations = { "iam.gke.io/gcp-service-account" = local.identity_email }
  }
  automount_service_account_token = true
}

# Each secret's latest version, as /run/secrets/nexgile/<NAME>.
resource "kubernetes_manifest" "secrets" {
  count = length(local.file_secrets) > 0 ? 1 : 0
  manifest = {
    apiVersion = "secrets-store.csi.x-k8s.io/v1"
    kind       = "SecretProviderClass"
    metadata   = { name = var.name, namespace = kubernetes_namespace_v1.this.metadata[0].name }
    spec = {
      provider   = "gke"
      parameters = { secrets = yamlencode([for k, ref in local.file_secrets : { resourceName = "${ref}/versions/latest", path = k }]) }
    }
  }
}

resource "kubernetes_deployment_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels
  }
  wait_for_rollout = false

  spec {
    # The autoscaler owns the count after the first apply.
    replicas               = var.min_instances
    revision_history_limit = 5

    selector {
      match_labels = local.selector
    }

    strategy {
      type = "RollingUpdate"
      rolling_update {
        max_unavailable = "0"
        max_surge       = "1"
      }
    }

    template {
      metadata {
        labels = local.labels
      }
      spec {
        service_account_name             = kubernetes_service_account_v1.this.metadata[0].name
        automount_service_account_token  = true
        enable_service_links             = false
        termination_grace_period_seconds = 60
        node_selector                    = { (local.host_pool_label.key) = local.host_pool_label.value }

        toleration {
          key      = local.host_pool_label.key
          operator = "Equal"
          value    = local.host_pool_label.value
          effect   = "NoSchedule"
        }

        # Spread over the zones (two in production, OPS-02 step 3).
        topology_spread_constraint {
          max_skew           = 1
          topology_key       = "topology.kubernetes.io/zone"
          when_unsatisfiable = "DoNotSchedule"
          label_selector {
            match_labels = local.selector
          }
        }

        # The image's own unprivileged user (infra/Dockerfile.api).
        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          run_as_group    = 1000
          fs_group        = 1000
          seccomp_profile {
            type = "RuntimeDefault"
          }
        }

        container {
          name              = var.name
          image             = var.image
          image_pull_policy = "IfNotPresent"

          port {
            name           = "http"
            container_port = var.port
          }
          port {
            name           = "internal"
            container_port = var.internal_port
          }

          dynamic "env" {
            for_each = local.environment
            content {
              name  = env.key
              value = env.value
            }
          }

          resources {
            requests = { cpu = tostring(var.cpu), memory = "${var.memory_mb}Mi" }
            limits   = { cpu = tostring(var.cpu), memory = "${var.memory_mb}Mi" }
          }

          liveness_probe {
            http_get {
              path = var.health_path
              port = "http"
            }
            period_seconds    = 10
            failure_threshold = 3
          }

          readiness_probe {
            http_get {
              path = var.readiness_path
              port = "http"
            }
            period_seconds    = 5
            failure_threshold = 2
          }

          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            run_as_non_root            = true
            capabilities {
              drop = ["ALL"]
            }
          }

          volume_mount {
            name       = "tmp"
            mount_path = "/tmp"
          }

          dynamic "volume_mount" {
            for_each = length(local.file_secrets) > 0 ? [1] : []
            content {
              name       = "secrets"
              mount_path = "/run/secrets/nexgile"
              read_only  = true
            }
          }
        }

        volume {
          name = "tmp"
          empty_dir {
            size_limit = "1Gi"
          }
        }

        dynamic "volume" {
          for_each = length(local.file_secrets) > 0 ? [1] : []
          content {
            name = "secrets"
            csi {
              driver            = "secrets-store-gke.csi.k8s.io"
              read_only         = true
              volume_attributes = { secretProviderClass = var.name }
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [spec[0].replicas]
  }

  depends_on = [
    google_container_node_pool.service,
    kubernetes_manifest.secrets,
    google_service_account_iam_member.workload_identity,
    google_secret_manager_secret_iam_member.service,
    google_secret_manager_secret_iam_member.kubernetes,
  ]
}

# Both listeners, in the cluster: the internal one at <name>.<namespace>.svc.
resource "kubernetes_service_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels
  }
  spec {
    type     = "ClusterIP"
    selector = local.selector
    port {
      name        = "http"
      port        = var.port
      target_port = "http"
    }
    port {
      name        = "internal"
      port        = var.internal_port
      target_port = "internal"
    }
  }
}

resource "kubernetes_horizontal_pod_autoscaler_v2" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    min_replicas = var.min_instances
    max_replicas = var.max_instances
    scale_target_ref {
      api_version = "apps/v1"
      kind        = "Deployment"
      name        = kubernetes_deployment_v1.this.metadata[0].name
    }
    metric {
      type = "Resource"
      resource {
        name = "cpu"
        target {
          type                = "Utilization"
          average_utilization = 70
        }
      }
    }
  }
}

# A drained host takes one instance at a time.
resource "kubernetes_pod_disruption_budget_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    max_unavailable = "1"
    selector {
      match_labels = local.selector
    }
  }
}

# Dataplane V2 enforces NetworkPolicy (cluster/gcp). In: the public listener
# from Google's load balancer ranges (a public service) or from the callers'
# namespaces (one that is not), the internal one from the runners' and the
# collector's ranges only. Out is the firewall's.
resource "kubernetes_network_policy_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    pod_selector {
      match_labels = local.selector
    }
    policy_types = ["Ingress"]

    dynamic "ingress" {
      for_each = var.public ? [1] : []
      content {
        dynamic "from" {
          for_each = local.google_lb_ranges
          content {
            ip_block {
              cidr = from.value
            }
          }
        }
        ports {
          protocol = "TCP"
          port     = tostring(var.port)
        }
      }
    }

    dynamic "ingress" {
      for_each = var.public ? [] : [1]
      content {
        from {
          namespace_selector {
            match_expressions {
              key      = local.identity_label
              operator = "In"
              values   = local.caller_accounts
            }
          }
        }
        ports {
          protocol = "TCP"
          port     = tostring(var.port)
        }
      }
    }

    dynamic "ingress" {
      for_each = length(var.internal_allowed_subnet_ids) > 0 ? [1] : []
      content {
        dynamic "from" {
          for_each = local.internal_peers
          content {
            ip_block {
              cidr = from.value
            }
          }
        }
        ports {
          protocol = "TCP"
          port     = tostring(var.internal_port)
        }
      }
    }
  }
}

# ── A public service: the backend service the CDN routes to ────────────────

# GKE's NEG controller makes a NEG of the pods in every zone of the region
# and keeps its endpoints to the ready pods. It writes neg-status once the
# NEGs exist; the apply waits for every zone.
resource "kubernetes_manifest" "neg" {
  count = var.public ? 1 : 0
  manifest = {
    apiVersion = "v1"
    kind       = "Service"
    metadata = {
      name        = "${var.name}-neg"
      namespace   = kubernetes_namespace_v1.this.metadata[0].name
      labels      = local.labels
      annotations = { "cloud.google.com/neg" = jsonencode({ exposed_ports = { (tostring(var.port)) = { name = local.neg_name } }, zones = ["*"] }) }
    }
    spec = {
      type     = "ClusterIP"
      selector = local.selector
      ports    = [{ name = "http", port = var.port, targetPort = "http", protocol = "TCP" }]
    }
  }

  wait {
    fields = {
      "metadata.annotations[\"cloud.google.com/neg-status\"]" = local.neg_ready
    }
  }

  timeouts {
    create = "15m"
    update = "15m"
  }
}

resource "google_compute_health_check" "this" {
  count       = var.public ? 1 : 0
  name        = local.name
  description = "nexgile ${var.env}: ${var.name}'s readiness"

  http_health_check {
    port_specification = "USE_SERVING_PORT"
    request_path       = var.readiness_path
  }

  log_config {
    enable = true
  }
}

# OPS-13 step 5: the per-IP limit, on the backend service the CDN's load
# balancer sends the API's paths to (it sees the client's address). Cloud
# Armor refuses only with 403, 404, 429 or 502, so the body limit (413) stays
# with platform-api's own limit.
resource "google_compute_security_policy" "edge" {
  count       = var.public ? 1 : 0
  name        = "${local.name}-edge"
  description = "nexgile ${var.env}: OPS-13's per-IP limit on ${var.name}"
  type        = "CLOUD_ARMOR"

  # Staging's load-test and penetration-test ranges skip the limit.
  dynamic "rule" {
    for_each = { for i, c in local.exempt_chunks : tostring(900 + i) => c }
    content {
      priority    = tonumber(rule.key)
      action      = "allow"
      description = "Load-test and penetration-test ranges (OPS-08, OPS-15)"
      match {
        versioned_expr = "SRC_IPS_V1"
        config {
          src_ip_ranges = rule.value
        }
      }
    }
  }

  rule {
    priority    = 1000
    action      = "throttle"
    description = "Per client address"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(${local.edge.rate_limit.status})"
      enforce_on_key = "IP"
      rate_limit_threshold {
        count        = local.edge.rate_limit.requests
        interval_sec = local.edge.rate_limit.window_seconds
      }
    }
  }

  rule {
    priority    = 2147483647
    action      = "allow"
    description = "Everything else"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
  }
}

# HTTP to the pods: Google encrypts traffic between its load balancers and
# backends in its network. The timeout is how long a WebSocket stays open
# (the gateway pings every 30 s, PLT-08).
resource "google_compute_backend_service" "this" {
  count                           = var.public ? 1 : 0
  name                            = local.name
  description                     = "nexgile ${var.env}: ${var.name}"
  load_balancing_scheme           = "EXTERNAL_MANAGED"
  protocol                        = "HTTP"
  timeout_sec                     = var.lb_idle_timeout_seconds
  connection_draining_timeout_sec = 30
  enable_cdn                      = false
  health_checks                   = [google_compute_health_check.this[0].id]
  security_policy                 = google_compute_security_policy.edge[0].id

  dynamic "backend" {
    for_each = local.zones
    content {
      group                 = "projects/${local.project}/zones/${backend.value}/networkEndpointGroups/${local.neg_name}"
      balancing_mode        = "RATE"
      max_rate_per_endpoint = 1000
    }
  }

  log_config {
    enable      = true
    sample_rate = 1
  }

  depends_on = [kubernetes_manifest.neg, google_compute_firewall.load_balancer]
}

locals {
  outputs = {
    # The CDN's load balancer routes to load_balancer; this URL only names it.
    public_url       = var.public ? "https://${coalesce(var.origin_host_name, "${var.name}.${local.namespace}.svc.cluster.local")}" : null
    load_balancer    = var.public ? { id = google_compute_backend_service.this[0].id } : null
    internal_address = "${var.name}.${local.namespace}.svc.cluster.local:${var.internal_port}"
    service_identity = "serviceAccount:${local.identity_email}"
  }
}
