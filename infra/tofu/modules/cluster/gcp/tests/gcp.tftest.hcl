# Tests of the Google Cloud cluster folder (OPS-02 M2) on a mocked provider: no
# project needed.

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
  mock_data "google_compute_subnetwork" {
    defaults = {
      network       = "projects/nexgile-staging/global/networks/nexgile-staging"
      ip_cidr_range = "10.20.0.0/20"
    }
  }
  mock_resource "google_service_account" {
    defaults = {
      email = "nexgile-staging-gke-node@nexgile-staging.iam.gserviceaccount.com"
    }
  }
  mock_resource "google_container_cluster" {
    defaults = {
      endpoint           = "10.20.0.2"
      cluster_ipv4_cidr  = "10.4.0.0/17"
      services_ipv4_cidr = "10.8.0.0/22"
    }
  }
}

variables {
  env                 = "staging"
  kubernetes_version  = "1.37"
  subnet_ids          = ["projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-us-central1-a", "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-us-central1-b"]
  kms_key_id          = "projects/nexgile-staging/locations/us-central1/keyRings/nexgile-staging/cryptoKeys/nexgile-staging-data"
  admin_identities    = ["group:nexgile-staging-admins@example.com"]
  deployer_identities = ["nexgile-staging-deploy@nexgile-staging.iam.gserviceaccount.com"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "a_regional_cluster_with_only_its_system_pool" {
  command = plan

  assert {
    condition     = google_container_cluster.this.name == "nexgile-staging" && google_container_cluster.this.location == "us-central1" && google_container_cluster.this.min_master_version == "1.37" && one(google_container_cluster.this.release_channel).channel == "REGULAR"
    error_message = "The cluster is nexgile-<env>, regional, on the version asked or later."
  }
  assert {
    condition     = google_container_cluster.this.initial_node_count == null && length(google_container_cluster.this.node_config) == 0 && length(google_container_cluster.this.node_pool) == 0
    error_message = "No default node pool: workloads land on the modules' own node pools."
  }
  assert {
    condition     = google_container_cluster.this.subnetwork == var.subnet_ids[0] && google_container_cluster.this.networking_mode == "VPC_NATIVE"
    error_message = "The nodes are in the first private subnet (a Google Cloud subnet spans the region's zones), with VPC-native addresses."
  }
  assert {
    condition     = one(google_container_node_pool.system.node_config).taint[0].key == "components.gke.io/gke-managed-components" && one(google_container_node_pool.system.node_config).taint[0].effect == "NO_SCHEDULE"
    error_message = "The system pool runs GKE's own components only."
  }
  assert {
    condition     = one(google_container_node_pool.system.autoscaling).total_min_node_count == 1 && one(google_container_node_pool.system.autoscaling).total_max_node_count == 4
    error_message = "Staging's system pool runs one to four nodes."
  }
}

run "the_api_answers_only_inside_the_network_by_default" {
  command = plan

  assert {
    condition     = one(google_container_cluster.this.private_cluster_config).enable_private_nodes && one(google_container_cluster.this.private_cluster_config).enable_private_endpoint
    error_message = "Private nodes, and no public endpoint unless api_allowed_cidrs names one."
  }
  assert {
    condition     = !one(one(google_container_cluster.this.control_plane_endpoints_config).dns_endpoint_config).allow_external_traffic
    error_message = "The DNS endpoint, which would answer from anywhere with IAM alone, is closed."
  }
  assert {
    condition     = !one(google_container_cluster.this.master_authorized_networks_config).gcp_public_cidrs_access_enabled && length(one(google_container_cluster.this.master_authorized_networks_config).cidr_blocks) == 0
    error_message = "No outside range may reach the API, Google Cloud's own public ranges included."
  }
  assert {
    condition     = !one(one(google_container_cluster.this.private_cluster_config).master_global_access_config).enabled
    error_message = "The private endpoint answers in the cluster's region only."
  }
}

run "an_engineer_address_opens_the_public_endpoint_to_it_alone" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.7/32"]
  }

  assert {
    condition     = !one(google_container_cluster.this.private_cluster_config).enable_private_endpoint && [for c in one(google_container_cluster.this.master_authorized_networks_config).cidr_blocks : c.cidr_block] == ["203.0.113.7/32"]
    error_message = "The public endpoint admits only the listed range."
  }
  assert {
    condition     = one(google_container_cluster.this.private_cluster_config).enable_private_nodes && !one(google_container_cluster.this.master_authorized_networks_config).gcp_public_cidrs_access_enabled
    error_message = "The nodes stay private, and Google Cloud's public ranges stay out."
  }
}

run "secrets_are_encrypted_with_the_data_key_and_every_log_is_kept" {
  command = plan

  assert {
    condition     = one(google_container_cluster.this.database_encryption).state == "ENCRYPTED" && one(google_container_cluster.this.database_encryption).key_name == var.kms_key_id
    error_message = "Kubernetes Secrets are encrypted with the data key."
  }
  assert {
    condition     = one(google_container_node_pool.system.node_config).boot_disk_kms_key == var.kms_key_id
    error_message = "The system nodes' disks are encrypted with the data key."
  }
  assert {
    condition     = toset([for g in google_kms_crypto_key_iam_member.agents : g.member]) == toset(["serviceAccount:service-123456789012@container-engine-robot.iam.gserviceaccount.com", "serviceAccount:service-123456789012@compute-system.iam.gserviceaccount.com"]) && alltrue([for g in google_kms_crypto_key_iam_member.agents : g.crypto_key_id == var.kms_key_id && g.role == "roles/cloudkms.cryptoKeyEncrypterDecrypter"])
    error_message = "GKE's and Compute Engine's service agents, and nobody else here, may use the data key."
  }
  assert {
    condition     = toset(one(google_container_cluster.this.logging_config).enable_components) == toset(["SYSTEM_COMPONENTS", "APISERVER", "CONTROLLER_MANAGER", "SCHEDULER", "WORKLOADS"])
    error_message = "Every log GKE can send goes to Cloud Logging."
  }
  assert {
    condition     = !google_container_cluster.this.deletion_protection
    error_message = "Staging can be deleted."
  }
}

run "networkpolicy_is_enforced_and_pods_use_workload_identity" {
  command = plan

  assert {
    condition     = google_container_cluster.this.datapath_provider == "ADVANCED_DATAPATH" && one(one(google_container_cluster.this.addons_config).network_policy_config).disabled
    error_message = "Dataplane V2 enforces NetworkPolicy (the older Calico add-on stays off)."
  }
  assert {
    condition     = one(google_container_cluster.this.workload_identity_config).workload_pool == "nexgile-staging.svc.id.goog" && one(one(google_container_node_pool.system.node_config).workload_metadata_config).mode == "GKE_METADATA"
    error_message = "Pods get their rights through workload identity, and the node's own credentials stay hidden from them."
  }
  assert {
    condition     = one(google_container_cluster.this.secret_manager_config).enabled
    error_message = "Secret Manager entries mount as files."
  }
  assert {
    condition     = !google_container_cluster.this.enable_legacy_abac && !one(one(google_container_cluster.this.master_auth).client_certificate_config).issue_client_certificate && google_container_cluster.this.enable_shielded_nodes
    error_message = "RBAC only, no client certificate, shielded nodes."
  }
}

run "the_system_nodes_are_hardened_and_have_their_own_identity" {
  command = plan

  assert {
    condition     = one(google_container_node_pool.system.node_config).image_type == "COS_CONTAINERD" && one(one(google_container_node_pool.system.node_config).shielded_instance_config).enable_secure_boot && one(one(google_container_node_pool.system.node_config).shielded_instance_config).enable_integrity_monitoring
    error_message = "Container-Optimized OS with secure boot and integrity monitoring."
  }
  assert {
    condition     = one(one(google_container_node_pool.system.node_config).kubelet_config).insecure_kubelet_readonly_port_enabled == "FALSE" && one(google_container_node_pool.system.node_config).metadata["disable-legacy-endpoints"] == "true"
    error_message = "No read-only kubelet port and no legacy metadata endpoints."
  }
  assert {
    condition     = one(google_container_node_pool.system.management).auto_repair && one(google_container_node_pool.system.management).auto_upgrade && one(google_container_node_pool.system.network_config).enable_private_nodes
    error_message = "Nodes are repaired and upgraded automatically, and have no public address."
  }
  assert {
    condition     = google_project_iam_member.node.role == "roles/container.defaultNodeServiceAccount" && google_project_iam_member.node.member == "serviceAccount:nexgile-staging-gke-node@nexgile-staging.iam.gserviceaccount.com" && google_service_account.node.account_id == "nexgile-staging-gke-node"
    error_message = "The nodes' own service account may write logs and metrics, nothing more."
  }
}

run "the_system_nodes_reach_only_the_cluster_inside_the_network" {
  command = apply

  assert {
    condition     = google_compute_firewall.system_egress.direction == "EGRESS" && google_compute_firewall.system_egress.priority == 1000 && google_compute_firewall.system_egress.target_service_accounts == toset(["nexgile-staging-gke-node@nexgile-staging.iam.gserviceaccount.com"])
    error_message = "The rule applies to the system nodes alone, ahead of the network's deny-all rule."
  }
  assert {
    condition     = google_compute_firewall.system_egress.destination_ranges == toset(["10.20.0.0/20", "10.4.0.0/17", "10.8.0.0/22"])
    error_message = "The system nodes reach the private subnets (the control plane and the nodes) and the cluster's pods and services, nothing else."
  }
}

run "admins_get_the_cluster_and_the_deploy_identity_only_its_credentials" {
  command = plan

  assert {
    condition     = google_project_iam_member.access["admin-0"].role == "roles/container.admin" && google_project_iam_member.access["admin-0"].member == "group:nexgile-staging-admins@example.com"
    error_message = "admin_identities get the cluster."
  }
  assert {
    condition     = google_project_iam_member.access["deployer-0"].role == "roles/container.clusterViewer" && google_project_iam_member.access["deployer-0"].member == "serviceAccount:nexgile-staging-deploy@nexgile-staging.iam.gserviceaccount.com"
    error_message = "The deploy identity may fetch credentials only; its rights in the services' namespaces are role bindings there."
  }
  assert {
    condition     = length(google_project_iam_member.access) == 2
    error_message = "One grant per identity, and none for anyone else."
  }
}

run "production_cannot_be_deleted_and_keeps_two_system_nodes" {
  command = plan
  variables {
    env                 = "production"
    admin_identities    = ["group:nexgile-production-admins@example.com"]
    deployer_identities = ["serviceAccount:nexgile-production-deploy@nexgile-production.iam.gserviceaccount.com"]
  }

  assert {
    condition     = google_container_cluster.this.deletion_protection && one(google_container_node_pool.system.autoscaling).total_min_node_count == 2
    error_message = "Production's cluster has deletion protection and at least two system nodes."
  }
  assert {
    condition     = google_project_iam_member.access["deployer-0"].member == "serviceAccount:nexgile-production-deploy@nexgile-production.iam.gserviceaccount.com"
    error_message = "An identity already written as an IAM member is kept as it is."
  }
}

run "an_identity_that_is_not_a_member_is_refused" {
  command = plan
  variables {
    admin_identities = ["break-glass"]
  }
  expect_failures = [google_container_cluster.this]
}

run "a_personal_email_without_its_member_type_is_refused" {
  command = plan
  variables {
    deployer_identities = ["someone@example.com"]
  }
  expect_failures = [google_container_cluster.this]
}

run "a_key_that_is_not_a_cloud_kms_key_is_refused" {
  command = plan
  variables {
    kms_key_id = "nexgile-staging-data"
  }
  expect_failures = [google_container_cluster.this]
}

run "no_runner_subnet_attaches_nothing" {
  command = plan

  assert {
    condition     = length(one(google_container_cluster.this.ip_allocation_policy).additional_ip_ranges_config) == 0
    error_message = "Without runner subnets the cluster has its default subnet alone."
  }
}

run "the_runner_subnets_join_the_cluster_with_their_pod_ranges" {
  command = plan
  variables {
    runner_subnet_ids = ["projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-runner-us-central1-a", "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-runner-us-central1-b"]
  }
  override_data {
    target = data.google_compute_subnetwork.runner[0]
    values = {
      secondary_ip_range = [{ range_name = "runner-pods", ip_cidr_range = "100.64.0.0/20", reserved_internal_range = "" }]
    }
  }
  override_data {
    target = data.google_compute_subnetwork.runner[1]
    values = {
      secondary_ip_range = [{ range_name = "runner-pods", ip_cidr_range = "100.64.16.0/20", reserved_internal_range = "" }]
    }
  }

  assert {
    condition = [for c in one(google_container_cluster.this.ip_allocation_policy).additional_ip_ranges_config : "${c.subnetwork} ${join(",", c.pod_ipv4_range_names)}"] == [
      "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-runner-us-central1-a runner-pods",
      "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-runner-us-central1-b runner-pods",
    ]
    error_message = "Each runner subnet joins the cluster with its own pod ranges, so the runners' node pool can use it (OPS-17 step 2)."
  }
  assert {
    condition     = google_container_cluster.this.subnetwork == var.subnet_ids[0]
    error_message = "The cluster's default subnet stays the first private one."
  }
}

run "a_runner_subnet_named_twice_is_refused" {
  command = plan
  variables {
    runner_subnet_ids = ["projects/p/regions/r/subnetworks/a", "projects/p/regions/r/subnetworks/a"]
  }
  expect_failures = [var.runner_subnet_ids]
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.cluster_id == "nexgile-staging" && output.api_endpoint == "https://10.20.0.2" && output.ca_certificate == google_container_cluster.this.master_auth[0].cluster_ca_certificate
    error_message = "The cluster's name, API and certificate authority come from GKE."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
