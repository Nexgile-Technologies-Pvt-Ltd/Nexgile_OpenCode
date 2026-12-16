# Tests of the Google Cloud runner-hosts folder (OPS-17 step 2) on mocked
# google and kubernetes providers: no project, no cluster.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
  mock_data "google_container_cluster" {
    defaults = {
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
  mock_data "google_compute_subnetwork" {
    defaults = {
      network            = "https://www.googleapis.com/compute/v1/projects/nexgile-staging/global/networks/nexgile-staging"
      ip_cidr_range      = "10.20.96.0/22"
      secondary_ip_range = [{ range_name = "runner-pods", ip_cidr_range = "100.64.0.0/20", reserved_internal_range = "" }]
    }
  }
  mock_resource "google_service_account" {
    defaults = {
      email = "nexgile-staging-runners@nexgile-staging.iam.gserviceaccount.com"
    }
  }
}

mock_provider "kubernetes" {}

variables {
  env          = "staging"
  cluster_id   = "nexgile-staging"
  subnet_ids   = ["projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-runner-us-central1-a", "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-runner-us-central1-b"]
  subnet_cidrs = ["10.20.96.0/22", "10.20.100.0/22"]
  host_size    = "8-vcpu-32-gb"
  min_hosts    = 1
  max_hosts    = 4
  runtime = {
    isolation       = "microvm"
    runtime_class   = "microvm"
    user_namespaces = false
  }
  kms_key_id         = "projects/nexgile-staging/locations/us-central1/keyRings/nexgile-staging/cryptoKeys/nexgile-staging-data"
  image_repository   = "us-central1-docker.pkg.dev/nexgile-staging/nexgile-staging/cloud-runner"
  ingress_identities = ["serviceAccount:nexgile-staging-objects@nexgile-staging.iam.gserviceaccount.com"]
  platform_internal = {
    address = "platform-api.nexgile-platform-api.svc.cluster.local"
    port    = 8081
  }
  egress = {
    nat_egress_ips = ["192.0.2.10", "192.0.2.11"]
  }
  denied_cidrs       = ["10.20.0.0/20", "10.20.16.0/20"]
  internal_dns_zones = ["cluster.local"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "runners_get_a_microvm_node_pool_of_their_own" {
  command = plan

  assert {
    condition     = google_container_node_pool.runners.cluster == "nexgile-staging" && google_container_node_pool.runners.location == "us-central1" && google_container_node_pool.runners.max_pods_per_node == 32
    error_message = "The pool joins the environment's cluster, across the region, with 32 pods a host at most."
  }
  assert {
    condition     = one(one(google_container_node_pool.runners.node_config).sandbox_config).type == "MICROVM" && one(one(google_container_node_pool.runners.node_config).advanced_machine_features).enable_nested_virtualization
    error_message = "Each runner pod runs in GKE Sandbox's microVM class, which needs nested virtualization on the host."
  }
  assert {
    condition     = one(google_container_node_pool.runners.node_config).machine_type == "n4-standard-8" && one(google_container_node_pool.runners.node_config).image_type == "COS_CONTAINERD"
    error_message = "8-vcpu-32-gb is an n4-standard-8 (a series with nested virtualization) on Container-Optimized OS."
  }
  assert {
    condition     = one(google_container_node_pool.runners.network_config).subnetwork == var.subnet_ids[0] && one(google_container_node_pool.runners.network_config).pod_range == "runner-pods" && one(google_container_node_pool.runners.network_config).enable_private_nodes
    error_message = "The hosts and their pods are in the first runner subnet and its pod range, with private addresses only."
  }
  assert {
    condition     = one(google_container_node_pool.runners.node_config).labels["nexgile.com/host-pool"] == "runners" && one(google_container_node_pool.runners.node_config).taint[0].key == "nexgile.com/host-pool" && one(google_container_node_pool.runners.node_config).taint[0].value == "runners" && one(google_container_node_pool.runners.node_config).taint[0].effect == "NO_SCHEDULE"
    error_message = "The pool carries the contract's host-pool label and taint, so nothing else lands there."
  }
  assert {
    condition     = one(google_container_node_pool.runners.autoscaling).total_min_node_count == 1 && one(google_container_node_pool.runners.autoscaling).total_max_node_count == 4
    error_message = "Autoscaling runs min_hosts to max_hosts."
  }
}

run "the_hosts_give_pods_no_credentials_and_are_hardened" {
  command = plan

  assert {
    condition     = one(google_container_node_pool.runners.node_config).service_account == "nexgile-staging-runners@nexgile-staging.iam.gserviceaccount.com" && one(one(google_container_node_pool.runners.node_config).workload_metadata_config).mode == "GKE_METADATA"
    error_message = "The hosts run as their own identity, and pods get credentials only through workload identity, which runners have none of."
  }
  assert {
    condition     = one(google_container_node_pool.runners.node_config).boot_disk_kms_key == var.kms_key_id && one(google_container_node_pool.runners.node_config).disk_type == "hyperdisk-balanced"
    error_message = "Boot disks are Hyperdisk Balanced, which N4 takes, encrypted with the data key."
  }
  assert {
    condition     = one(one(google_container_node_pool.runners.node_config).shielded_instance_config).enable_secure_boot && one(google_container_node_pool.runners.node_config).metadata["disable-legacy-endpoints"] == "true" && one(one(google_container_node_pool.runners.node_config).kubelet_config).insecure_kubelet_readonly_port_enabled == "FALSE"
    error_message = "Secure boot, no legacy metadata endpoints, no read-only kubelet port."
  }
  assert {
    condition     = one(one(google_container_node_pool.runners.node_config).kubelet_config).pod_pids_limit == 4096
    error_message = "Every pod has a pids limit: the largest resource class's."
  }
  assert {
    condition     = google_project_iam_member.runners.role == "roles/container.defaultNodeServiceAccount" && google_artifact_registry_repository_iam_member.runners.role == "roles/artifactregistry.reader" && google_artifact_registry_repository_iam_member.runners.repository == "nexgile-staging" && google_artifact_registry_repository_iam_member.runners.location == "us-central1" && google_artifact_registry_repository_iam_member.runners.project == "nexgile-staging"
    error_message = "The hosts write logs and metrics and read the runner image's repository, nothing else."
  }
}

run "firewall_rules_render_the_contract" {
  command = plan
  # The second runner subnet's own pod range.
  override_data {
    target = data.google_compute_subnetwork.runner[1]
    values = {
      network            = "https://www.googleapis.com/compute/v1/projects/nexgile-staging/global/networks/nexgile-staging"
      ip_cidr_range      = "10.20.100.0/22"
      secondary_ip_range = [{ range_name = "runner-pods", ip_cidr_range = "100.64.16.0/20", reserved_internal_range = "" }]
    }
  }

  assert {
    condition     = google_compute_firewall.from_platform.direction == "INGRESS" && google_compute_firewall.from_platform.source_ranges == toset(["10.4.0.0/17"]) && toset(one(google_compute_firewall.from_platform.allow).ports) == toset(["9100", "9101"]) && google_compute_firewall.from_platform.target_service_accounts == toset(["nexgile-staging-runners@nexgile-staging.iam.gserviceaccount.com"])
    error_message = "Only the cluster's own pods reach a runner, on its RPC and health ports (the NetworkPolicy narrows it to platform-api)."
  }
  assert {
    condition     = google_compute_firewall.within_pool.source_ranges == toset(["100.64.0.0/20", "100.64.16.0/20"]) && toset(one(google_compute_firewall.within_pool.allow).ports) == toset(["3128"])
    error_message = "Runners reach the egress gateway on the pool, on its port alone."
  }
  assert {
    condition     = google_compute_firewall.to_cluster.destination_ranges == toset(["10.20.0.2/32", "10.4.0.0/17", "10.8.0.0/22", "100.64.0.0/20", "100.64.16.0/20"]) && toset([for a in google_compute_firewall.to_cluster.allow : "${a.protocol} ${join(",", a.ports)}"]) == toset(["tcp 443,53,8081,3128", "udp 53"])
    error_message = "Inside the network the hosts reach the control plane, the cluster's DNS, platform-api's internal listener and the gateway, on those ports alone."
  }
  assert {
    condition     = google_compute_firewall.internet.direction == "EGRESS" && google_compute_firewall.internet.destination_ranges == toset(["0.0.0.0/0"]) && toset(one(google_compute_firewall.internet.allow).ports) == toset(["80", "443"]) && one(google_compute_firewall.internet.allow).protocol == "tcp"
    error_message = "Out to the internet only on 80 and 443, through the NAT (RUN-09's gateway)."
  }
  assert {
    condition     = alltrue([for f in [google_compute_firewall.from_platform, google_compute_firewall.within_pool, google_compute_firewall.to_cluster, google_compute_firewall.internet] : f.network == "https://www.googleapis.com/compute/v1/projects/nexgile-staging/global/networks/nexgile-staging" && f.log_config[0].metadata == "INCLUDE_ALL_METADATA"])
    error_message = "Every rule is on the environment's network and logged."
  }
}

run "the_collector_s_port_joins_when_there_is_one" {
  command = plan
  variables {
    otlp_collector = { address = "otel-collector.nexgile-observability.svc.cluster.local" }
  }

  assert {
    condition     = contains(flatten([for a in google_compute_firewall.to_cluster.allow : a.ports if a.protocol == "tcp"]), "4318")
    error_message = "Runners reach the collector's OTLP/HTTP port when the environment runs one."
  }
}

run "workspace_volumes_are_encrypted_hyperdisks_that_outlive_their_pod" {
  command = plan

  assert {
    condition     = kubernetes_storage_class_v1.volumes.storage_provisioner == "pd.csi.storage.gke.io" && kubernetes_storage_class_v1.volumes.parameters["type"] == "hyperdisk-balanced" && kubernetes_storage_class_v1.volumes.parameters["disk-encryption-kms-key"] == var.kms_key_id
    error_message = "Volumes are Hyperdisk Balanced through GKE's CSI driver, encrypted with the data key."
  }
  assert {
    condition     = kubernetes_storage_class_v1.volumes.reclaim_policy == "Retain" && kubernetes_storage_class_v1.volumes.volume_binding_mode == "WaitForFirstConsumer" && kubernetes_storage_class_v1.volumes.allow_volume_expansion
    error_message = "A volume outlives its pod until the provider deletes it, is made in the pod's zone, and can grow."
  }
  assert {
    condition     = kubernetes_manifest.snapshot_class.manifest.driver == "pd.csi.storage.gke.io" && kubernetes_manifest.snapshot_class.manifest.deletionPolicy == "Retain"
    error_message = "Snapshots use the same driver and outlive their VolumeSnapshot object (OPS-06)."
  }
}

run "network_policies_keep_runners_to_the_gateway_and_platform_api" {
  command = plan
  # The second runner subnet's own pod range.
  override_data {
    target = data.google_compute_subnetwork.runner[1]
    values = {
      network            = "https://www.googleapis.com/compute/v1/projects/nexgile-staging/global/networks/nexgile-staging"
      ip_cidr_range      = "10.20.100.0/22"
      secondary_ip_range = [{ range_name = "runner-pods", ip_cidr_range = "100.64.16.0/20", reserved_internal_range = "" }]
    }
  }

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].name == "nexgile-runners" && kubernetes_namespace_v1.runners.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "The runners' namespace enforces the restricted Pod Security Standard."
  }
  assert {
    condition     = join(",", one(kubernetes_network_policy_v1.runners.spec).policy_types) == "Ingress,Egress" && length(one(kubernetes_network_policy_v1.runners.spec).egress) == 2 && alltrue([for e in one(kubernetes_network_policy_v1.runners.spec).egress : alltrue([for p in e.ports : p.port != "53"])]) && length(one(kubernetes_network_policy_v1.runners.spec).ingress) == 1
    error_message = "Runners take traffic from platform-api alone, and reach the gateway and platform-api's internal listener alone: no DNS, since runner pods have no resolver."
  }
  assert {
    condition = toset(one(one(one(kubernetes_network_policy_v1.gateway.spec).egress[0].to).ip_block).except) == toset([
      "169.254.0.0/16", "10.20.0.0/20", "10.20.16.0/20", "10.20.96.0/22", "10.20.100.0/22",
      "100.64.0.0/20", "100.64.16.0/20", "10.4.0.0/17", "10.8.0.0/22",
    ])
    error_message = "The gateway never reaches link-local and metadata, the private and runner subnets, other runners' pods, or the cluster's pods and services."
  }
  assert {
    condition     = length(one(kubernetes_network_policy_v1.gateway.spec).ingress) == 0 && contains(one(kubernetes_network_policy_v1.gateway.spec).policy_types, "Ingress")
    error_message = "The module lets no pod into a gateway: NetworkPolicies add up, so a rule here would let every runner into every workspace's gateway. platform-api's binding adds one policy per workspace for its own runners."
  }
  assert {
    condition     = contains(one(kubernetes_network_policy_v1.gateway.spec).policy_types, "Egress") && length(one(kubernetes_network_policy_v1.gateway.spec).egress) == 2
    error_message = "The gateway's way out: the internet on 80 and 443 outside the denied ranges, and DNS."
  }
}

run "platform_api_gets_the_runner_providers_verbs_and_no_more" {
  command = plan

  assert {
    condition = toset(flatten([for r in kubernetes_role_v1.runner_provider.rule : [for g in r.api_groups : [for res in r.resources : [for v in r.verbs : "${g}/${res}:${v}"]]]])) == toset([
      "/pods:get", "/pods:list", "/pods:create", "/pods:delete",
      "/configmaps:get", "/configmaps:list", "/configmaps:create", "/configmaps:delete",
      "/services:get", "/services:create", "/services:delete",
      "networking.k8s.io/networkpolicies:get", "networking.k8s.io/networkpolicies:create", "networking.k8s.io/networkpolicies:update",
      "/secrets:create", "/secrets:update", "/secrets:delete",
      "/persistentvolumeclaims:get", "/persistentvolumeclaims:create", "/persistentvolumeclaims:delete",
      "snapshot.storage.k8s.io/volumesnapshots:get", "snapshot.storage.k8s.io/volumesnapshots:list", "snapshot.storage.k8s.io/volumesnapshots:create", "snapshot.storage.k8s.io/volumesnapshots:delete",
    ])
    error_message = "The Role grants what kubernetes-host.ts calls and nothing else: no watch, patch, exec or logs, Secrets are never read back, claims are never listed, and no NetworkPolicy is listed or deleted (its claim's garbage collection deletes it)."
  }
  assert {
    condition     = kubernetes_role_v1.runner_provider.metadata[0].namespace == "nexgile-runners" && kubernetes_role_binding_v1.runner_provider.metadata[0].namespace == "nexgile-runners"
    error_message = "The Role and its binding hold in the runners' namespace only."
  }
  assert {
    condition     = length(kubernetes_role_binding_v1.runner_provider.subject) == 1 && kubernetes_role_binding_v1.runner_provider.subject[0].kind == "ServiceAccount" && kubernetes_role_binding_v1.runner_provider.subject[0].name == "platform-api" && kubernetes_role_binding_v1.runner_provider.subject[0].namespace == "nexgile-platform-api"
    error_message = "Only platform-api's service account (api-service's) gets the Role."
  }
  assert {
    condition     = kubernetes_role_binding_v1.runner_provider.role_ref[0].kind == "Role" && kubernetes_role_binding_v1.runner_provider.role_ref[0].name == kubernetes_role_v1.runner_provider.metadata[0].name
    error_message = "The binding names the Role, not a ClusterRole."
  }
}

run "retained_disks_are_released_with_get_and_patch_only" {
  command = plan

  assert {
    condition = toset(flatten([for r in kubernetes_cluster_role_v1.runner_volume_reclaim.rule : [for g in r.api_groups : [for res in r.resources : [for v in r.verbs : "${g}/${res}:${v}"]]]])) == toset([
      "/persistentvolumes:get", "/persistentvolumes:patch",
      "snapshot.storage.k8s.io/volumesnapshotcontents:get", "snapshot.storage.k8s.io/volumesnapshotcontents:patch",
    ])
    error_message = "Cluster-wide, the provider may only read and patch persistent volumes and snapshot contents (RUNNER_K8S_RECLAIM=retain)."
  }
  assert {
    condition     = length(kubernetes_cluster_role_binding_v1.runner_volume_reclaim.subject) == 1 && kubernetes_cluster_role_binding_v1.runner_volume_reclaim.subject[0].name == "platform-api" && kubernetes_cluster_role_binding_v1.runner_volume_reclaim.subject[0].namespace == "nexgile-platform-api" && kubernetes_cluster_role_binding_v1.runner_volume_reclaim.role_ref[0].name == "nexgile-runner-volume-reclaim"
    error_message = "Only platform-api's service account may release a retained disk."
  }
}

run "an_admission_policy_narrows_what_rbac_cannot" {
  command = plan

  assert {
    condition     = kubernetes_manifest.provider_policy.manifest.kind == "ValidatingAdmissionPolicy" && kubernetes_manifest.provider_policy.manifest.metadata.name == "nexgile-runner-provider" && kubernetes_manifest.provider_policy.manifest.spec.failurePolicy == "Fail"
    error_message = "A ValidatingAdmissionPolicy that fails closed."
  }
  assert {
    condition     = [for c in kubernetes_manifest.provider_policy.manifest.spec.matchConditions : c.expression] == ["request.userInfo.username == 'system:serviceaccount:nexgile-platform-api:platform-api'"]
    error_message = "It judges platform-api's service account alone, the identity platform-access.tf's Role and ClusterRole are bound to."
  }
  assert {
    condition = toset(flatten([for r in kubernetes_manifest.provider_policy.manifest.spec.matchConstraints.resourceRules : [for g in r.apiGroups : [for res in r.resources : [for op in r.operations : "${g}/${res}:${op}"]]]])) == toset([
      "/persistentvolumes:CREATE", "/persistentvolumes:UPDATE", "/persistentvolumes:DELETE",
      "snapshot.storage.k8s.io/volumesnapshotcontents:CREATE", "snapshot.storage.k8s.io/volumesnapshotcontents:UPDATE", "snapshot.storage.k8s.io/volumesnapshotcontents:DELETE",
      "networking.k8s.io/networkpolicies:CREATE", "networking.k8s.io/networkpolicies:UPDATE", "networking.k8s.io/networkpolicies:DELETE",
    ])
    error_message = "It sees every write to the objects RBAC cannot narrow: persistent volumes, snapshot contents and NetworkPolicies (a patch arrives as an UPDATE)."
  }
  assert {
    condition     = alltrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : length(v.message) > 0 && v.reason == "Forbidden"])
    error_message = "Every rule says why it refused, as a 403 Forbidden (the binding reports it as unauthorized, not as a changed object)."
  }
  assert {
    condition     = anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "variables.before.spec[variables.ref].namespace == 'nexgile-runners'")])
    error_message = "A volume or snapshot content is changed only when bound to a claim or snapshot in the runners' namespace."
  }
  assert {
    condition     = anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "!(request.name in ['nexgile-runner', 'nexgile-egress-gateway'])")])
    error_message = "The module's own two NetworkPolicies are never written or deleted by platform-api."
  }
  assert {
    condition     = strcontains(one([for v in kubernetes_manifest.provider_policy.manifest.spec.variables : v.expression if v.name == "egressSpec"]), "'port': dyn(3128)")
    error_message = "A workspace's NetworkPolicy opens the gateway port and nothing else."
  }
  assert {
    condition     = kubernetes_manifest.provider_policy_binding.manifest.spec.policyName == "nexgile-runner-provider" && kubernetes_manifest.provider_policy_binding.manifest.spec.validationActions == ["Deny"] && !can(kubernetes_manifest.provider_policy_binding.manifest.spec.matchResources)
    error_message = "The binding denies what the policy refuses, everywhere in the cluster (persistent volumes and snapshot contents are cluster-scoped)."
  }
}

run "the_admission_policy_follows_the_namespace_and_the_gateway_port" {
  command = plan
  variables {
    namespace = "nexgile-runners-blue"
    egress    = { nat_egress_ips = ["192.0.2.10"], gateway_port = 8888 }
  }

  assert {
    condition     = anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "variables.before.spec[variables.ref].namespace == 'nexgile-runners-blue'")]) && anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "request.namespace == 'nexgile-runners-blue'")])
    error_message = "The policy names the module's namespace."
  }
  assert {
    condition     = strcontains(one([for v in kubernetes_manifest.provider_policy.manifest.spec.variables : v.expression if v.name == "egressSpec"]), "'port': dyn(8888)")
    error_message = "The policy names the module's gateway port."
  }
}

run "platform_api_reads_its_runtime_class_and_no_other" {
  command = plan

  assert {
    condition     = length(kubernetes_cluster_role_v1.runner_runtime_class.rule) == 1 && kubernetes_cluster_role_v1.runner_runtime_class.rule[0].api_groups == tolist(["node.k8s.io"]) && kubernetes_cluster_role_v1.runner_runtime_class.rule[0].resources == tolist(["runtimeclasses"]) && kubernetes_cluster_role_v1.runner_runtime_class.rule[0].verbs == tolist(["get"])
    error_message = "platform-api may only read a RuntimeClass, never list or change one."
  }
  assert {
    condition     = kubernetes_cluster_role_v1.runner_runtime_class.rule[0].resource_names == tolist(["microvm"])
    error_message = "Only the runner pods' own RuntimeClass (runtime.runtime_class, GKE's microVM class)."
  }
  assert {
    condition     = length(kubernetes_cluster_role_binding_v1.runner_runtime_class.subject) == 1 && kubernetes_cluster_role_binding_v1.runner_runtime_class.subject[0].name == "platform-api" && kubernetes_cluster_role_binding_v1.runner_runtime_class.subject[0].namespace == "nexgile-platform-api" && kubernetes_cluster_role_binding_v1.runner_runtime_class.role_ref[0].name == "nexgile-runner-runtime-class"
    error_message = "Only platform-api's service account reads it."
  }
}

run "each_runner_pod_gets_a_dns_name_from_the_headless_service" {
  command = plan

  assert {
    condition     = kubernetes_service_v1.runners.metadata[0].name == "nexgile-runners" && kubernetes_service_v1.runners.metadata[0].namespace == "nexgile-runners" && kubernetes_service_v1.runners.spec[0].cluster_ip == "None"
    error_message = "A headless Service named as RUNNER_K8S_SERVICE's default, in the runners' namespace."
  }
  assert {
    condition     = length(kubernetes_service_v1.runners.spec[0].selector) == 1 && kubernetes_service_v1.runners.spec[0].selector["app.kubernetes.io/name"] == "nexgile-runner" && kubernetes_service_v1.runners.spec[0].publish_not_ready_addresses
    error_message = "It selects the runner pods and names them as soon as they have an address."
  }
  assert {
    condition     = toset([for p in kubernetes_service_v1.runners.spec[0].port : "${p.name}:${p.port}>${p.target_port}"]) == toset(["rpc:9100>rpc", "health:9101>health"])
    error_message = "The runner's RPC and health ports, by the pod's port names."
  }
}

run "without_user_namespaces_the_namespace_enforces_restricted_and_no_policy_is_made" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].labels == tomap({ "pod-security.kubernetes.io/enforce" = "restricted", "app.kubernetes.io/part-of" = "nexgile-cloud" })
    error_message = "With the cloud's microVM class (no pod user namespaces), the runners' namespace enforces restricted, and sets no other level."
  }
  assert {
    condition     = length(kubernetes_manifest.pod_security_policy) == 0 && length(kubernetes_manifest.pod_security_policy_binding) == 0
    error_message = "Without pod user namespaces there is no pod security admission policy."
  }
}

# This cloud refuses a runtime with pod user namespaces (its precondition, in
# the refusal runs). pod-security.tf's other path is planned here on its own:
# the namespace and what it depends on.
run "with_user_namespaces_the_namespace_enforces_baseline_and_a_policy_keeps_restricted" {
  command = plan
  variables {
    runtime   = { isolation = "sandboxed-runtime", runtime_class = "nexgile-runner", user_namespaces = true }
    namespace = "nexgile-runners-blue"
  }
  plan_options {
    target = [kubernetes_namespace_v1.runners]
  }

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].labels == tomap({ "pod-security.kubernetes.io/enforce" = "baseline", "pod-security.kubernetes.io/warn" = "restricted", "pod-security.kubernetes.io/audit" = "restricted", "app.kubernetes.io/part-of" = "nexgile-cloud" })
    error_message = "With pod user namespaces the namespace enforces baseline, and warns and audits against restricted."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy[0].manifest.kind == "ValidatingAdmissionPolicy" && kubernetes_manifest.pod_security_policy[0].manifest.metadata.name == "nexgile-runner-pod-security" && kubernetes_manifest.pod_security_policy[0].manifest.spec.failurePolicy == "Fail"
    error_message = "An admission policy that fails closed keeps the restricted rules."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy[0].manifest.spec.matchConstraints.namespaceSelector.matchLabels["kubernetes.io/metadata.name"] == "nexgile-runners-blue"
    error_message = "The policy judges the pods of the runners' namespace only."
  }
  assert {
    condition = toset(flatten([for r in kubernetes_manifest.pod_security_policy[0].manifest.spec.matchConstraints.resourceRules : [for res in r.resources : [for op in r.operations : "${res}:${op}"]]])) == toset([
      "pods:CREATE", "pods:UPDATE", "pods/ephemeralcontainers:CREATE", "pods/ephemeralcontainers:UPDATE",
    ])
    error_message = "It sees a pod's creation and an ephemeral container added to one."
  }
  assert {
    condition     = length(kubernetes_manifest.pod_security_policy[0].manifest.spec.validations) == 7 && alltrue([for v in kubernetes_manifest.pod_security_policy[0].manifest.spec.validations : startswith(v.message, "violates PodSecurity \"restricted\": ") && v.reason == "Forbidden"])
    error_message = "Each of the seven rules refuses as PodSecurity does (403, a message the binding reports as invalid)."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy_binding[0].manifest.spec.policyName == "nexgile-runner-pod-security" && kubernetes_manifest.pod_security_policy_binding[0].manifest.spec.validationActions == ["Deny"]
    error_message = "The binding denies what the policy refuses."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.runtime_class_name == "microvm" && output.runner_identity == "nexgile-staging-runners@nexgile-staging.iam.gserviceaccount.com" && output.volume_storage_class == "nexgile-runner-volumes" && output.host_pool_id != ""
    error_message = "The outputs name GKE's microVM class, the hosts' identity and the volumes' storage class."
  }
  assert {
    condition     = join(",", output.egress_ips) == "192.0.2.10,192.0.2.11" && output.runner_settings.runtime_class == "microvm" && !output.runner_settings.user_namespaces
    error_message = "The contract's outputs carry the runtime as GCP runs it."
  }
}

run "a_conformance_run_names_its_hosts_and_says_conformance" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = google_compute_firewall.internet.name == "nexgile-confab12cd-runners-internet" && local.tags["nexgile:env"] == "conformance" && one(google_container_node_pool.runners.node_config).resource_labels["nexgile_env"] == "conformance"
    error_message = "A conformance run's names carry the run, and its hosts say conformance."
  }
}

# The privileged init container of runtime.guest_user_namespaces was tried in
# AWS's Nitro Sandbox alone (#437).
run "guest_user_namespaces_are_refused_on_this_cloud" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "microvm", user_namespaces = false, guest_user_namespaces = true }
  }
  expect_failures = [google_service_account.runners]
}

run "a_sandboxed_runtime_other_than_gke_s_microvm_is_refused" {
  command = plan
  variables {
    runtime = { isolation = "sandboxed-runtime", runtime_class = "gvisor", user_namespaces = true }
  }
  expect_failures = [google_service_account.runners]
}

run "a_host_size_that_is_not_an_n4_machine_is_refused" {
  command = plan
  variables {
    host_size = "6-vcpu-24-gb"
  }
  expect_failures = [google_service_account.runners]
}

run "a_host_size_with_an_odd_memory_ratio_is_refused" {
  command = plan
  variables {
    host_size = "8-vcpu-20-gb"
  }
  expect_failures = [google_service_account.runners]
}

run "an_image_outside_artifact_registry_is_refused" {
  command = plan
  variables {
    image_repository = "ghcr.io/nexgile/cloud-runner"
  }
  expect_failures = [google_service_account.runners]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
