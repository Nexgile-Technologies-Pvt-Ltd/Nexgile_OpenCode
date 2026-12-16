# Tests of the Google Cloud api-service folder (OPS-02 M2) on mocked google and
# kubernetes providers: no project, no cluster. The default variables are
# platform-api in staging, with object-storage's identity.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
  mock_data "google_container_cluster" {
    defaults = {
      master_version     = "1.37.1-gke.1076000"
      network            = "projects/nexgile-staging/global/networks/nexgile-staging"
      subnetwork         = "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-a"
      cluster_ipv4_cidr  = "10.4.0.0/17"
      services_ipv4_cidr = "10.8.0.0/22"
      private_cluster_config = [{
        enable_private_endpoint     = true
        enable_private_nodes        = true
        master_global_access_config = []
        master_ipv4_cidr_block      = ""
        peering_name                = ""
        private_endpoint            = "10.20.0.2"
        private_endpoint_subnetwork = ""
        public_endpoint             = ""
      }]
    }
  }
  mock_data "google_compute_zones" {
    defaults = {
      names = ["us-central1-c", "us-central1-a", "us-central1-f", "us-central1-b"]
    }
  }
  mock_data "google_compute_subnetwork" {
    defaults = {
      ip_cidr_range      = "10.20.96.0/22"
      secondary_ip_range = [{ range_name = "runner-pods", ip_cidr_range = "100.64.0.0/20", reserved_internal_range = "" }]
    }
  }
  mock_resource "google_service_account" {
    defaults = {
      email = "nx-stag-platform-api-0b4e-n@nexgile-staging.iam.gserviceaccount.com"
    }
  }
}

mock_provider "kubernetes" {}

variables {
  env           = "staging"
  cluster_id    = "nexgile-staging"
  image         = "us-central1-docker.pkg.dev/nexgile-staging/nexgile-staging/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu           = 1
  memory_mb     = 2048
  min_instances = 1
  max_instances = 4
  subnet_ids = [
    "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-a",
    "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-b",
  ]
  identity = { id = "nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com" }
  env_vars = {
    PLATFORM_PUBLIC_URL = "https://app.staging.example.com"
  }
  secret_refs = {
    DATABASE_URL            = { ref = "projects/nexgile-staging/secrets/nexgile-staging-DATABASE_URL" }
    PLATFORM_OPERATOR_TOKEN = { ref = "projects/nexgile-staging/secrets/nexgile-staging-PLATFORM_OPERATOR_TOKEN" }
  }
  internal_allowed_subnet_ids = ["projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-runner-a"]
  internal_tls = {
    cert_ref = "projects/nexgile-staging/secrets/nexgile-staging-INTERNAL_TLS_CERT"
    key_ref  = "projects/nexgile-staging/secrets/nexgile-staging-INTERNAL_TLS_KEY"
  }
  edge_allowed_cidrs = ["198.51.100.0/24"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_service_gets_a_node_pool_of_its_own" {
  command = plan

  assert {
    condition     = google_container_node_pool.service.name == "nexgile-platform-api" && google_container_node_pool.service.cluster == "nexgile-staging" && google_container_node_pool.service.location == "us-central1"
    error_message = "The pool joins the environment's cluster, across the region."
  }
  assert {
    condition     = one(google_container_node_pool.service.node_config).machine_type == "n4-standard-2" && one(google_container_node_pool.service.node_config).image_type == "COS_CONTAINERD"
    error_message = "One vCPU and 2 GB fit an n4-standard-2 with room for GKE's agents, on Container-Optimized OS."
  }
  assert {
    condition     = one(google_container_node_pool.service.autoscaling).total_min_node_count == 1 && one(google_container_node_pool.service.autoscaling).total_max_node_count == 5
    error_message = "As many hosts as instances, and one more for a rollout."
  }
  assert {
    condition     = one(google_container_node_pool.service.node_config).labels["nexgile.com/host-pool"] == "platform-api" && one(google_container_node_pool.service.node_config).taint[0].key == "nexgile.com/host-pool" && one(google_container_node_pool.service.node_config).taint[0].value == "platform-api" && one(google_container_node_pool.service.node_config).taint[0].effect == "NO_SCHEDULE"
    error_message = "The pool carries the service's host-pool label and taint, so nothing else lands there."
  }
  assert {
    condition     = one(one(google_container_node_pool.service.node_config).workload_metadata_config).mode == "GKE_METADATA" && one(google_container_node_pool.service.network_config).enable_private_nodes && one(one(google_container_node_pool.service.node_config).shielded_instance_config).enable_secure_boot
    error_message = "Pods get credentials only through workload identity; the hosts have private addresses only and secure boot."
  }
  assert {
    condition     = google_service_account.nodes.account_id == "nx-stag-platform-api-${substr(sha1("platform-api"), 0, 4)}-n" && length(google_service_account.nodes.account_id) <= 30
    error_message = "The nodes have an identity of their own, within Google's 30 characters."
  }
  assert {
    condition     = google_artifact_registry_repository_iam_member.nodes.role == "roles/artifactregistry.reader" && google_artifact_registry_repository_iam_member.nodes.repository == "nexgile-staging" && google_artifact_registry_repository_iam_member.nodes.location == "us-central1" && google_project_iam_member.nodes.role == "roles/container.defaultNodeServiceAccount"
    error_message = "The nodes may pull from the image's repository and write logs and metrics, nothing else."
  }
}

run "it_runs_as_its_workload_identity_and_mounts_its_secrets" {
  command = plan

  assert {
    condition     = length(google_service_account.service) == 0 && google_service_account_iam_member.workload_identity.service_account_id == "projects/nexgile-staging/serviceAccounts/nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"
    error_message = "With object-storage's identity given, the module makes none and binds that one."
  }
  assert {
    condition     = google_service_account_iam_member.workload_identity.role == "roles/iam.workloadIdentityUser" && google_service_account_iam_member.workload_identity.member == "serviceAccount:nexgile-staging.svc.id.goog[nexgile-platform-api/platform-api]"
    error_message = "Only the service's Kubernetes service account may act as it."
  }
  assert {
    condition     = kubernetes_service_account_v1.this.metadata[0].annotations["iam.gke.io/gcp-service-account"] == "nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"
    error_message = "The Kubernetes service account names the Google one."
  }
  assert {
    condition     = toset(keys(google_secret_manager_secret_iam_member.service)) == toset(["DATABASE_URL", "PLATFORM_OPERATOR_TOKEN", "INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY"]) && alltrue([for k, m in google_secret_manager_secret_iam_member.service : m.role == "roles/secretmanager.secretAccessor" && m.member == "serviceAccount:nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"])
    error_message = "The identity may read each of its secrets and the internal listener's certificate and key, one grant each."
  }
  assert {
    condition     = google_secret_manager_secret_iam_member.kubernetes["DATABASE_URL"].member == "principal://iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/nexgile-staging.svc.id.goog/subject/ns/nexgile-platform-api/sa/platform-api" && google_secret_manager_secret_iam_member.kubernetes["DATABASE_URL"].secret_id == "projects/nexgile-staging/secrets/nexgile-staging-DATABASE_URL"
    error_message = "The Kubernetes service account may read them too, as Google's page for the add-on grants."
  }
  assert {
    condition = kubernetes_manifest.secrets[0].manifest.spec.provider == "gke" && toset(yamldecode(kubernetes_manifest.secrets[0].manifest.spec.parameters.secrets)) == toset([
      { resourceName = "projects/nexgile-staging/secrets/nexgile-staging-DATABASE_URL/versions/latest", path = "DATABASE_URL" },
      { resourceName = "projects/nexgile-staging/secrets/nexgile-staging-PLATFORM_OPERATOR_TOKEN/versions/latest", path = "PLATFORM_OPERATOR_TOKEN" },
      { resourceName = "projects/nexgile-staging/secrets/nexgile-staging-INTERNAL_TLS_CERT/versions/latest", path = "INTERNAL_TLS_CERT" },
      { resourceName = "projects/nexgile-staging/secrets/nexgile-staging-INTERNAL_TLS_KEY/versions/latest", path = "INTERNAL_TLS_KEY" },
    ])
    error_message = "GKE's Secret Manager add-on mounts each secret's latest version under its name."
  }
  assert {
    condition     = one(kubernetes_deployment_v1.this.spec[0].template[0].spec[0].volume[1].csi).driver == "secrets-store-gke.csi.k8s.io" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].volume_mount[1].mount_path == "/run/secrets/nexgile"
    error_message = "The secrets are files under /run/secrets/nexgile, through the add-on's driver."
  }
  assert {
    condition     = { for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e.name => e.value } == output.environment && output.environment["DATABASE_URL_FILE"] == "/run/secrets/nexgile/DATABASE_URL" && output.environment["PLATFORM_INTERNAL_TLS_KEY"] == "/run/secrets/nexgile/INTERNAL_TLS_KEY"
    error_message = "The container starts with exactly the contract's environment."
  }
  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted" && kubernetes_namespace_v1.this.metadata[0].labels["nexgile.com/workload-identity"] == "nexgile-staging-api-storage"
    error_message = "The namespace enforces the restricted Pod Security Standard and carries its workload identity for other services' callers."
  }
}

run "the_pods_are_locked_down_and_spread" {
  command = plan

  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].run_as_user == "1000" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].seccomp_profile[0].type == "RuntimeDefault"
    error_message = "The image's user 1000 and the runtime's seccomp profile."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].read_only_root_filesystem && !kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].allow_privilege_escalation && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].capabilities[0].drop == tolist(["ALL"])
    error_message = "A read-only root, no privilege escalation, no capabilities."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].node_selector["nexgile.com/host-pool"] == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].toleration[0].value == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].topology_spread_constraint[0].topology_key == "topology.kubernetes.io/zone"
    error_message = "On the service's own pool, spread over the zones."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].readiness_probe[0].http_get[0].path == "/readyz" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].liveness_probe[0].http_get[0].path == "/healthz"
    error_message = "The contract's probes."
  }
  assert {
    condition     = kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].min_replicas == 1 && kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].max_replicas == 4 && kubernetes_pod_disruption_budget_v1.this.spec[0].max_unavailable == "1"
    error_message = "min_instances to max_instances, one instance down at a time."
  }
}

run "the_cdn_reaches_it_through_a_backend_service_over_negs" {
  command = plan

  assert {
    condition     = jsondecode(kubernetes_manifest.neg[0].manifest.metadata.annotations["cloud.google.com/neg"]) == { exposed_ports = { "8080" = { name = "nexgile-staging-platform-api" } }, zones = ["*"] }
    error_message = "GKE makes a NEG named for the service, of its public listener, in every zone of the region."
  }
  assert {
    condition = (
      can(regex(kubernetes_manifest.neg[0].wait[0].fields["metadata.annotations[\"cloud.google.com/neg-status\"]"], "{\"network_endpoint_groups\":{\"8080\":\"nexgile-staging-platform-api\"},\"zones\":[\"us-central1-a\", \"us-central1-b\", \"us-central1-c\", \"us-central1-f\"]}")) &&
      !can(regex(kubernetes_manifest.neg[0].wait[0].fields["metadata.annotations[\"cloud.google.com/neg-status\"]"], "{\"network_endpoint_groups\":{\"8080\":\"nexgile-staging-platform-api\"},\"zones\":[\"us-central1-a\",\"us-central1-b\",\"us-central1-c\"]}"))
    )
    error_message = "The apply waits until neg-status lists a NEG in each of the region's four zones, not three."
  }
  assert {
    condition     = google_compute_backend_service.this[0].load_balancing_scheme == "EXTERNAL_MANAGED" && google_compute_backend_service.this[0].protocol == "HTTP" && google_compute_backend_service.this[0].timeout_sec == 3600 && !google_compute_backend_service.this[0].enable_cdn
    error_message = "A global external backend service, never cached, whose timeout keeps the gateway's WebSockets open."
  }
  assert {
    condition = toset([for b in google_compute_backend_service.this[0].backend : b.group]) == toset([
      for z in ["us-central1-a", "us-central1-b", "us-central1-c", "us-central1-f"] : "projects/nexgile-staging/zones/${z}/networkEndpointGroups/nexgile-staging-platform-api"
    ])
    error_message = "One backend per zone: the NEG GKE made there."
  }
  assert {
    condition     = one(google_compute_health_check.this[0].http_health_check).request_path == "/readyz" && one(google_compute_health_check.this[0].http_health_check).port_specification == "USE_SERVING_PORT"
    error_message = "The load balancer sends traffic to ready pods only."
  }
  assert {
    condition     = google_compute_firewall.load_balancer[0].source_ranges == toset(["130.211.0.0/22", "35.191.0.0/16"]) && one(google_compute_firewall.load_balancer[0].allow).ports == tolist(["8080"])
    error_message = "Google's health checks and load balancer proxies reach the public listener, and only it."
  }
}

run "the_edge_limits_each_client_address" {
  command = plan

  assert {
    condition     = [for r in google_compute_security_policy.edge[0].rule : r if r.priority == 1000][0].action == "throttle" && one([for r in google_compute_security_policy.edge[0].rule : r if r.priority == 1000][0].rate_limit_options).rate_limit_threshold[0].count == 1200 && one([for r in google_compute_security_policy.edge[0].rule : r if r.priority == 1000][0].rate_limit_options).exceed_action == "deny(429)"
    error_message = "1,200 requests a minute per client address, then 429 (OPS-13)."
  }
  assert {
    condition     = one([for r in google_compute_security_policy.edge[0].rule : r if r.priority == 900][0].match).config[0].src_ip_ranges == toset(["198.51.100.0/24"]) && [for r in google_compute_security_policy.edge[0].rule : r if r.priority == 900][0].action == "allow"
    error_message = "Staging's load-test range skips the limit."
  }
}

run "the_network_opens_only_what_the_service_needs" {
  command = plan

  assert {
    condition     = google_compute_firewall.internal[0].source_ranges == toset(["10.20.96.0/22", "100.64.0.0/20"]) && one(google_compute_firewall.internal[0].allow).ports == tolist(["8081"])
    error_message = "The internal listener admits the runner subnet and its pod range only."
  }
  assert {
    condition     = google_compute_firewall.to_cluster.destination_ranges == toset(["10.20.0.2/32", "10.4.0.0/17", "10.8.0.0/22", "10.20.96.0/22", "100.64.0.0/20"])
    error_message = "Inside the network: the control plane, the cluster's pods and services, the runners and the collector."
  }
  assert {
    condition     = google_compute_firewall.database[0].destination_ranges == toset(["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]) && one(google_compute_firewall.database[0].allow).ports == tolist(["5432"])
    error_message = "PostgreSQL's port to Cloud SQL's private address."
  }
  assert {
    condition     = google_compute_firewall.internet[0].destination_ranges == toset(["0.0.0.0/0"]) && one(google_compute_firewall.internet[0].allow).ports == tolist(["443", "587"]) && google_compute_firewall.internet[0].priority == 1001
    error_message = "Out to the internet on 443, and 587 for email."
  }
  assert {
    condition     = alltrue([for f in concat(google_compute_firewall.load_balancer, google_compute_firewall.internal, [google_compute_firewall.to_cluster], google_compute_firewall.database, google_compute_firewall.internet) : f.target_service_accounts == toset(["nx-stag-platform-api-0b4e-n@nexgile-staging.iam.gserviceaccount.com"])])
    error_message = "Every rule applies to the service's nodes only."
  }
  assert {
    condition     = length(google_compute_firewall.from_cluster) == 0
    error_message = "A public service admits nothing else from the cluster."
  }
  assert {
    condition     = kubernetes_network_policy_v1.this.spec[0].policy_types == tolist(["Ingress"]) && length(kubernetes_network_policy_v1.this.spec[0].ingress) == 2
    error_message = "The NetworkPolicy has the public and the internal listener's rules."
  }
  assert {
    condition     = toset([for f in kubernetes_network_policy_v1.this.spec[0].ingress[0].from : f.ip_block[0].cidr]) == toset(["130.211.0.0/22", "35.191.0.0/16"]) && kubernetes_network_policy_v1.this.spec[0].ingress[0].ports[0].port == "8080"
    error_message = "The public listener from Google's load balancer ranges."
  }
  assert {
    condition     = toset([for f in kubernetes_network_policy_v1.this.spec[0].ingress[1].from : f.ip_block[0].cidr]) == toset(["10.20.96.0/22", "100.64.0.0/20"]) && kubernetes_network_policy_v1.this.spec[0].ingress[1].ports[0].port == "8081"
    error_message = "The internal listener from the runners' ranges."
  }
}

run "outputs_after_apply" {
  command = apply

  override_resource {
    target = google_compute_backend_service.this[0]
    values = {
      id = "projects/nexgile-staging/global/backendServices/nexgile-staging-platform-api"
    }
  }

  assert {
    condition     = can(regex("^(https://www\\.googleapis\\.com/compute/v1/)?projects/[^/]+/global/backendServices/[a-z]([-a-z0-9]*[a-z0-9])?$", output.load_balancer.id))
    error_message = "load_balancer is the global backend service cdn-static-site/gcp takes as api_load_balancer."
  }
  assert {
    condition     = output.public_url == "https://platform-api.nexgile-platform-api.svc.cluster.local" && can(regex("^https://[a-z0-9.-]+(:[0-9]+)?/?$", output.public_url))
    error_message = "public_url names the service in the form the CDN's api_origin_url takes."
  }
  assert {
    condition     = output.internal_address == "platform-api.nexgile-platform-api.svc.cluster.local:8081"
    error_message = "The internal listener is the cluster Service's."
  }
  assert {
    condition     = output.service_identity == "serviceAccount:nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"
    error_message = "service_identity is the IAM member postgres/gcp's allowed_from and the secrets' readers take."
  }
  assert {
    condition     = output.edge.rate_limit.requests == 1200 && output.health_check.readiness_path == "/readyz"
    error_message = "The contract's edge and health check."
  }
}

run "without_an_identity_the_service_makes_its_own" {
  command = plan

  variables {
    identity = null
  }

  assert {
    condition     = google_service_account.service[0].account_id == "nx-stag-platform-api-${substr(sha1("platform-api"), 0, 4)}" && google_service_account_iam_member.workload_identity.service_account_id == "projects/nexgile-staging/serviceAccounts/nx-stag-platform-api-0b4e-n@nexgile-staging.iam.gserviceaccount.com"
    error_message = "A service account of its own, which the Kubernetes service account acts as (the mock gives every account the same email)."
  }
}

run "the_knowledge_extract_service_is_reached_by_platform_api_only" {
  command = plan

  variables {
    name            = "knowledge-extract"
    public          = false
    internet_egress = false
    database_access = false
    allowed_callers = ["serviceAccount:nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"]
    identity        = null
    internal_tls    = null
    secret_refs = {
      KNOWLEDGE_EXTRACT_TOKEN = { ref = "projects/nexgile-staging/secrets/nexgile-staging-KNOWLEDGE_EXTRACT_TOKEN" }
    }
    internal_allowed_subnet_ids = []
    edge_allowed_cidrs          = []
  }

  assert {
    condition     = length(kubernetes_manifest.neg) == 0 && length(google_compute_backend_service.this) == 0 && length(google_compute_security_policy.edge) == 0 && length(google_compute_firewall.load_balancer) == 0
    error_message = "A service that is not public has no backend service, edge policy or load balancer rule."
  }
  assert {
    condition     = length(google_compute_firewall.internet) == 0 && length(google_compute_firewall.database) == 0 && length(google_compute_firewall.internal) == 0
    error_message = "No internet, no database, no internal listener rule."
  }
  assert {
    condition     = google_compute_firewall.from_cluster[0].source_ranges == toset(["10.4.0.0/17"]) && one(google_compute_firewall.from_cluster[0].allow).ports == tolist(["8080"])
    error_message = "The cluster's pods reach its listener; the NetworkPolicy narrows that."
  }
  assert {
    condition     = length(kubernetes_network_policy_v1.this.spec[0].ingress) == 1 && kubernetes_network_policy_v1.this.spec[0].ingress[0].from[0].namespace_selector[0].match_expressions[0].key == "nexgile.com/workload-identity" && kubernetes_network_policy_v1.this.spec[0].ingress[0].from[0].namespace_selector[0].match_expressions[0].values == toset(["nexgile-staging-api-storage"])
    error_message = "Only the namespace of the caller's identity (platform-api's) reaches it."
  }
  assert {
    condition     = google_container_node_pool.service.name == "nexgile-knowledge-extract" && google_service_account.nodes.account_id == "nx-stag-knowledge-extra-${substr(sha1("knowledge-extract"), 0, 4)}-n" && length(google_service_account.nodes.account_id) <= 30
    error_message = "Its own pool and node identity, the name shortened to fit 30 characters."
  }
  assert {
    condition     = output.public_url == null && output.load_balancer == null && output.edge == null
    error_message = "No public URL, load balancer or edge."
  }
}

run "production_exempts_no_address" {
  command = plan

  variables {
    env                = "production"
    cluster_id         = "nexgile-production"
    min_instances      = 2
    max_instances      = 10
    edge_allowed_cidrs = []
  }

  assert {
    condition     = length([for r in google_compute_security_policy.edge[0].rule : r if r.priority < 1000]) == 0
    error_message = "Production lets no address past the per-IP limit."
  }
  assert {
    condition     = one(google_container_node_pool.service.autoscaling).total_min_node_count == 2 && one(google_container_node_pool.service.autoscaling).total_max_node_count == 11
    error_message = "Two hosts at least in production."
  }
}

run "the_largest_instance_gets_a_host_it_fits" {
  command = plan

  variables {
    cpu       = 16
    memory_mb = 65536
  }

  assert {
    condition     = one(google_container_node_pool.service.node_config).machine_type == "n4-standard-32"
    error_message = "16 vCPUs and 64 GB need an n4-standard-32."
  }
}

run "a_secret_as_an_environment_variable_is_refused" {
  command = plan

  variables {
    secret_refs = {
      PLATFORM_SMTP_URL = { ref = "projects/nexgile-staging/secrets/nexgile-staging-PLATFORM_SMTP_URL", as = "env" }
    }
  }

  expect_failures = [google_service_account.nodes]
}

run "a_secret_outside_secret_manager_is_refused" {
  command = plan

  variables {
    secret_refs = {
      DATABASE_URL = { ref = "arn:aws:secretsmanager:us-east-2:123456789012:secret:nexgile/staging/DATABASE_URL" }
    }
  }

  expect_failures = [google_service_account.nodes]
}

run "an_image_outside_artifact_registry_is_refused" {
  command = plan

  variables {
    image = "registry.example.com/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }

  expect_failures = [google_service_account.nodes]
}

run "an_identity_that_is_not_a_service_account_is_refused" {
  command = plan

  variables {
    identity = { id = "arn:aws:iam::123456789012:role/nexgile-staging-api-storage" }
  }

  expect_failures = [google_service_account.nodes]
}

run "a_caller_that_is_not_a_service_account_is_refused" {
  command = plan

  variables {
    name            = "knowledge-extract"
    public          = false
    allowed_callers = ["sg-0123456789abcdef0"]
    internal_tls    = null
  }

  expect_failures = [google_service_account.nodes]
}

run "subnets_without_the_clusters_are_refused" {
  command = plan

  variables {
    subnet_ids = [
      "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-other-a",
      "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-other-b",
    ]
  }

  expect_failures = [google_service_account.nodes]
}

run "a_runner_subnet_with_more_than_four_pod_ranges_is_refused" {
  command = plan

  override_data {
    target = data.google_compute_subnetwork.internal_allowed["0"]
    values = {
      ip_cidr_range = "10.20.96.0/22"
      secondary_ip_range = [
        { range_name = "pods-0", ip_cidr_range = "100.64.0.0/20", reserved_internal_range = "" },
        { range_name = "pods-1", ip_cidr_range = "100.64.16.0/20", reserved_internal_range = "" },
        { range_name = "pods-2", ip_cidr_range = "100.64.32.0/20", reserved_internal_range = "" },
        { range_name = "pods-3", ip_cidr_range = "100.64.48.0/20", reserved_internal_range = "" },
        { range_name = "pods-4", ip_cidr_range = "100.64.64.0/20", reserved_internal_range = "" },
      ]
    }
  }

  expect_failures = [google_service_account.nodes]
}

run "a_cluster_too_old_for_negs_in_every_zone_is_refused" {
  command = plan

  override_data {
    target = data.google_container_cluster.this
    values = {
      master_version     = "1.36.2-gke.3103999"
      network            = "projects/nexgile-staging/global/networks/nexgile-staging"
      subnetwork         = "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-a"
      cluster_ipv4_cidr  = "10.4.0.0/17"
      services_ipv4_cidr = "10.8.0.0/22"
      private_cluster_config = [{
        enable_private_endpoint     = true
        enable_private_nodes        = true
        master_global_access_config = []
        master_ipv4_cidr_block      = ""
        peering_name                = ""
        private_endpoint            = "10.20.0.2"
        private_endpoint_subnetwork = ""
        public_endpoint             = ""
      }]
    }
  }

  expect_failures = [google_service_account.nodes]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan

  module {
    source = "./tests/unknown-ids"
  }
}

run "nobody_starts_a_task_by_default" {
  command = plan

  assert {
    condition     = length(kubernetes_role_v1.tasks) + length(kubernetes_role_binding_v1.tasks) + length(kubernetes_manifest.task_policy) + length(kubernetes_manifest.task_policy_binding) + length(kubernetes_network_policy_v1.tasks) == 0
    error_message = "Without task_commands no group may create a Job in the service's namespace."
  }
}

run "task_groups_start_jobs_only_through_the_admission_policy" {
  command = plan
  variables {
    task_commands = {
      "nexgile:operators"     = [{ command = ["bun", "src/admin/cli.ts"], args = true }, { command = ["bun", "scripts/launch-status.ts"], args = false }]
      "nexgile:launch-status" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }]
    }
  }

  assert {
    condition = jsonencode([for r in kubernetes_role_v1.tasks[0].rule : { groups = r.api_groups, resources = r.resources, verbs = sort(r.verbs), names = r.resource_names == null ? [] : sort(r.resource_names) }]) == jsonencode([
      { groups = ["batch"], resources = ["jobs"], verbs = sort(["create", "get", "list", "watch", "delete"]), names = [] },
      { groups = [""], resources = ["pods"], verbs = sort(["get", "list", "watch"]), names = [] },
      { groups = [""], resources = ["pods/log"], verbs = ["get"], names = [] },
      { groups = ["apps"], resources = ["deployments"], verbs = ["get"], names = ["platform-api"] },
    ])
    error_message = "The groups create, watch and delete Jobs, read pods and their logs, and read the service's own Deployment; nothing else (no exec, no secrets, no patch)."
  }
  assert {
    condition     = kubernetes_role_v1.tasks[0].metadata[0].namespace == "nexgile-platform-api" && [for s in kubernetes_role_binding_v1.tasks[0].subject : "${s.kind}/${s.name}"] == ["Group/nexgile:launch-status", "Group/nexgile:operators"]
    error_message = "The Role is in the service's namespace and bound to the task groups only."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy[0].manifest.kind == "ValidatingAdmissionPolicy" &&
      kubernetes_manifest.task_policy[0].manifest.metadata.name == "nexgile-platform-api-tasks" &&
      kubernetes_manifest.task_policy[0].manifest.spec.failurePolicy == "Fail" &&
      kubernetes_manifest.task_policy[0].manifest.spec.paramKind == { apiVersion = "apps/v1", kind = "Deployment" } &&
      kubernetes_manifest.task_policy[0].manifest.spec.matchConditions[0].expression == "request.userInfo.groups.exists(g, g in [\"nexgile:launch-status\",\"nexgile:operators\"])"
    )
    error_message = "The policy fails closed, reads the service's Deployment and judges the task groups' Jobs."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy[0].manifest.spec.variables[0] == { name = "withArgs", expression = jsonencode({ "nexgile:launch-status" = [], "nexgile:operators" = [["bun", "src/admin/cli.ts"]] }) } &&
      kubernetes_manifest.task_policy[0].manifest.spec.variables[1] == { name = "withoutArgs", expression = jsonencode({ "nexgile:launch-status" = [["bun", "scripts/launch-status.ts"]], "nexgile:operators" = [["bun", "scripts/launch-status.ts"]] }) }
    )
    error_message = "Each group's commands, with and without arguments, are the policy's."
  }
  assert {
    condition     = length(kubernetes_manifest.task_policy[0].manifest.spec.validations) == 8 + length(local.task_pod_fields) + 1 + length(local.task_container_fields) + length(local.task_container_absent) + 1
    error_message = "One rule per field tasks.tf names, besides the Job's and the command's."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy_binding[0].manifest.spec.paramRef == { name = "platform-api", namespace = "nexgile-platform-api", parameterNotFoundAction = "Deny" } &&
      kubernetes_manifest.task_policy_binding[0].manifest.spec.validationActions == ["Deny"] &&
      kubernetes_manifest.task_policy_binding[0].manifest.spec.matchResources.namespaceSelector.matchLabels == { "kubernetes.io/metadata.name" = "nexgile-platform-api" }
    )
    error_message = "The binding denies, in the service's namespace, against the live Deployment, and denies when it is missing."
  }
  assert {
    condition     = kubernetes_network_policy_v1.tasks[0].spec[0].pod_selector[0].match_labels == tomap({ "app.kubernetes.io/name" = "nexgile-platform-api-task" }) && kubernetes_network_policy_v1.tasks[0].spec[0].policy_types == tolist(["Ingress"]) && length(kubernetes_network_policy_v1.tasks[0].spec[0].ingress) == 0
    error_message = "A task's pod takes no connection."
  }
}

run "a_system_group_is_refused" {
  command = plan
  variables {
    task_commands = { "system:masters" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }] }
  }
  expect_failures = [var.task_commands]
}

run "a_command_with_shell_syntax_is_refused" {
  command = plan
  variables {
    task_commands = { "nexgile:operators" = [{ command = ["sh", "-c", "cat /run/secrets/*"], args = false }] }
  }
  expect_failures = [var.task_commands]
}

run "a_group_without_a_command_is_refused" {
  command = plan
  variables {
    task_commands = { "nexgile:operators" = [] }
  }
  expect_failures = [var.task_commands]
}
