# Tests of the Azure runner-hosts folder (OPS-17 step 2) on mocked azurerm and
# kubernetes providers: no subscription, no cluster.

mock_provider "azurerm" {
  mock_data "azurerm_kubernetes_cluster" {
    defaults = {
      id                     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerService/managedClusters/nexgile-staging"
      disk_encryption_set_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Compute/diskEncryptionSets/nexgile-staging-aks-disks"
      network_profile = [{
        dns_service_ip     = "10.0.0.10"
        docker_bridge_cidr = ""
        load_balancer_sku  = "standard"
        network_plugin     = "azure"
        network_policy     = "cilium"
        outbound_type      = "none"
        pod_cidr           = "10.244.0.0/16"
        service_cidr       = "10.0.0.0/16"
      }]
      kubelet_identity = [{
        client_id                 = "22222222-2222-2222-2222-222222222222"
        object_id                 = "11111111-1111-1111-1111-111111111111"
        user_assigned_identity_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging-aks-nodes/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-agentpool"
      }]
    }
  }
  mock_data "azurerm_subnet" {
    defaults = {
      address_prefixes = ["10.20.0.0/20"]
    }
  }
  mock_data "azurerm_container_registry" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerRegistry/registries/nexgilestaging1a2b3"
    }
  }
}

mock_provider "kubernetes" {}

variables {
  env          = "staging"
  cluster_id   = "nexgile-staging"
  subnet_ids   = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-runner-1", "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-runner-2"]
  subnet_cidrs = ["10.20.96.0/22", "10.20.100.0/22"]
  host_size    = "8-vcpu-32-gb"
  min_hosts    = 1
  max_hosts    = 4
  runtime = {
    isolation       = "microvm"
    runtime_class   = "kata-vm-isolation"
    user_namespaces = false
  }
  kms_key_id         = "https://nexgile-staging-kv.vault.azure.net/keys/nexgile-staging-data"
  image_repository   = "nexgilestaging1a2b3.azurecr.io/cloud-runner"
  ingress_identities = ["33333333-3333-3333-3333-333333333333"]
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

run "runners_get_a_pod_sandboxing_pool_per_zone" {
  command = plan

  assert {
    condition     = length(azurerm_kubernetes_cluster_node_pool.runners) == 2 && azurerm_kubernetes_cluster_node_pool.runners[0].name == "runners1" && azurerm_kubernetes_cluster_node_pool.runners[1].name == "runners2"
    error_message = "One pool per runner subnet."
  }
  assert {
    condition     = alltrue([for p in azurerm_kubernetes_cluster_node_pool.runners : p.workload_runtime == "KataVmIsolation" && p.os_sku == "AzureLinux" && p.mode == "User" && p.kubernetes_cluster_id == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerService/managedClusters/nexgile-staging"])
    error_message = "Each pool joins the environment's cluster and runs every pod in AKS Pod Sandboxing (a Kata VM a pod), on Azure Linux."
  }
  assert {
    condition     = alltrue([for p in azurerm_kubernetes_cluster_node_pool.runners : p.vm_size == "Standard_D8ds_v5"])
    error_message = "8-vcpu-32-gb is a Standard_D8ds_v5: generation 2, with nested virtualization."
  }
  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.runners[0].vnet_subnet_id == var.subnet_ids[0] && join(",", azurerm_kubernetes_cluster_node_pool.runners[0].zones) == "1" && azurerm_kubernetes_cluster_node_pool.runners[1].vnet_subnet_id == var.subnet_ids[1] && join(",", azurerm_kubernetes_cluster_node_pool.runners[1].zones) == "2"
    error_message = "Each pool is in its runner subnet and that subnet's zone."
  }
  assert {
    condition     = alltrue([for p in azurerm_kubernetes_cluster_node_pool.runners : p.node_labels["nexgile.com/host-pool"] == "runners" && join(",", p.node_taints) == "nexgile.com/host-pool=runners:NoSchedule" && p.max_pods == 32 && !p.node_public_ip_enabled])
    error_message = "The pools carry the contract's host-pool label and taint, 32 pods a host at most, and no public addresses."
  }
  assert {
    condition     = alltrue([for p in azurerm_kubernetes_cluster_node_pool.runners : p.auto_scaling_enabled && p.min_count == 1 && p.max_count == 2])
    error_message = "Each of the two pools scales its share of min_hosts to max_hosts, rounded up."
  }
  assert {
    condition     = alltrue([for p in azurerm_kubernetes_cluster_node_pool.runners : one(p.kubelet_config).pod_max_pid == 4096])
    error_message = "Every pod has a pids limit: the largest resource class's."
  }
}

run "eight_gb_a_vcpu_takes_the_memory_series" {
  command = plan
  variables {
    host_size = "16-vcpu-128-gb"
  }

  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.runners[0].vm_size == "Standard_E16ds_v5"
    error_message = "16-vcpu-128-gb is a Standard_E16ds_v5."
  }
}

run "the_hosts_pull_the_runner_image_and_nothing_else" {
  command = plan

  assert {
    condition     = azurerm_role_assignment.pull.role_definition_name == "AcrPull" && azurerm_role_assignment.pull.scope == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerRegistry/registries/nexgilestaging1a2b3" && azurerm_role_assignment.pull.principal_id == "11111111-1111-1111-1111-111111111111"
    error_message = "The cluster's kubelet identity may pull from the environment's registry, and is granted nothing else here."
  }
}

run "security_group_rules_follow_overlay_and_the_contract" {
  command = plan
  override_data {
    target = data.azurerm_subnet.private[1]
    values = { address_prefixes = ["10.20.16.0/20"] }
  }
  override_data {
    target = data.azurerm_subnet.api
    values = { address_prefixes = ["10.20.124.0/28"] }
  }

  assert {
    condition     = data.azurerm_subnet.private[0].name == "nexgile-staging-private-1" && data.azurerm_subnet.private[1].name == "nexgile-staging-private-2" && data.azurerm_subnet.api.name == "nexgile-staging-aks-api" && data.azurerm_subnet.api.virtual_network_name == "nexgile-staging"
    error_message = "The private and API server subnets are network/azure's, in the runners' network."
  }
  assert {
    condition = (
      toset(azurerm_network_security_rule.runners["cluster-in"].source_address_prefixes) == toset(["10.20.96.0/22", "10.20.100.0/22", "10.244.0.0/16", "10.20.0.0/20", "10.20.16.0/20"]) &&
      toset(azurerm_network_security_rule.runners["cluster-in"].destination_address_prefixes) == toset(["10.20.96.0/22", "10.20.100.0/22", "10.244.0.0/16"]) &&
      toset(azurerm_network_security_rule.runners["cluster-out"].destination_address_prefixes) == toset(["10.20.96.0/22", "10.20.100.0/22", "10.244.0.0/16", "10.20.0.0/20", "10.20.16.0/20"]) &&
      toset(azurerm_network_security_rule.runners["private-in"].source_address_prefixes) == toset(["10.20.96.0/22", "10.20.100.0/22"]) &&
      toset(azurerm_network_security_rule.runners["private-out"].destination_address_prefixes) == toset(["10.20.96.0/22", "10.20.100.0/22"])
    )
    error_message = "Inside the cluster, Microsoft's list for Azure CNI Overlay: every port between node subnets, from them to the pod range, and within the pod range."
  }
  assert {
    condition = (
      toset(azurerm_network_security_rule.runners["nodes-to-api"].destination_address_prefixes) == toset(["10.20.124.0/28"]) && toset(azurerm_network_security_rule.runners["nodes-to-api"].destination_port_ranges) == toset(["443", "4443"]) &&
      azurerm_network_security_rule.runners["api-from-nodes"].network_security_group_name == "nexgile-staging-aks-api" &&
      toset(azurerm_network_security_rule.runners["api-to-kubelet"].destination_port_ranges) == toset(["10250"]) &&
      toset(azurerm_network_security_rule.runners["kubelet-from-api"].source_address_prefixes) == toset(["10.20.124.0/28"])
    )
    error_message = "The hosts reach the API server on 443 and 4443, and the API server the kubelets on 10250."
  }
  assert {
    condition     = azurerm_network_security_rule.runners["internet-out"].destination_address_prefix == "Internet" && toset(azurerm_network_security_rule.runners["internet-out"].destination_port_ranges) == toset(["80", "443"]) && azurerm_network_security_rule.runners["internet-out"].protocol == "Tcp" && azurerm_network_security_rule.runners["internet-out"].network_security_group_name == "nexgile-staging-runner"
    error_message = "Out to the internet only on TCP 80 and 443, through the zone's NAT gateway (RUN-09's gateway)."
  }
  assert {
    condition     = alltrue([for r in azurerm_network_security_rule.runners : r.access == "Allow" && r.resource_group_name == "nexgile-staging" && startswith(r.name, "nexgile-staging-runners-") && contains(["nexgile-staging-runner", "nexgile-staging-private", "nexgile-staging-aks-api"], r.network_security_group_name)])
    error_message = "Every rule allows, in the environment's groups, under the runners' names."
  }
  assert {
    condition     = length(distinct([for r in azurerm_network_security_rule.runners : "${r.network_security_group_name} ${r.direction} ${r.priority}"])) == length(azurerm_network_security_rule.runners) && alltrue([for r in azurerm_network_security_rule.runners : r.network_security_group_name == "nexgile-staging-runner" || r.priority >= 330])
    error_message = "No two rules of a group and direction share a priority, and the rules in the private and API server groups stay clear of the cluster's (300 to 320)."
  }
}

run "workspace_volumes_are_encrypted_disks_that_outlive_their_pod" {
  command = plan

  assert {
    condition     = kubernetes_storage_class_v1.volumes.storage_provisioner == "disk.csi.azure.com" && kubernetes_storage_class_v1.volumes.parameters["diskEncryptionSetID"] == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Compute/diskEncryptionSets/nexgile-staging-aks-disks" && kubernetes_storage_class_v1.volumes.parameters["diskEncryptionType"] == "EncryptionAtRestWithCustomerKey"
    error_message = "Volumes are Azure Disks encrypted with the data key through the cluster's disk encryption set."
  }
  assert {
    condition     = kubernetes_storage_class_v1.volumes.reclaim_policy == "Retain" && kubernetes_storage_class_v1.volumes.volume_binding_mode == "WaitForFirstConsumer" && kubernetes_storage_class_v1.volumes.allow_volume_expansion
    error_message = "A volume outlives its pod until the provider deletes it, is made in the pod's zone, and can grow."
  }
  assert {
    condition     = kubernetes_manifest.snapshot_class.manifest.driver == "disk.csi.azure.com" && kubernetes_manifest.snapshot_class.manifest.deletionPolicy == "Retain"
    error_message = "Snapshots use the same driver and outlive their VolumeSnapshot object (OPS-06)."
  }
}

run "network_policies_keep_runners_to_the_gateway_and_platform_api" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].name == "nexgile-runners" && kubernetes_namespace_v1.runners.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "The runners' namespace enforces the restricted Pod Security Standard."
  }
  assert {
    condition     = join(",", one(kubernetes_network_policy_v1.runners.spec).policy_types) == "Ingress,Egress" && length(one(kubernetes_network_policy_v1.runners.spec).egress) == 3 && length(one(kubernetes_network_policy_v1.runners.spec).ingress) == 1
    error_message = "Runners take traffic from platform-api alone, and reach the gateway, platform-api's internal listener and DNS alone."
  }
  assert {
    condition = toset(one(one(one(kubernetes_network_policy_v1.gateway.spec).egress[0].to).ip_block).except) == toset([
      "169.254.0.0/16", "10.20.0.0/20", "10.20.16.0/20", "10.20.96.0/22", "10.20.100.0/22", "10.244.0.0/16", "10.0.0.0/16",
    ])
    error_message = "The gateway never reaches link-local and metadata, the private and runner subnets, any pod (other runners included) or the cluster's services."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.runtime_class_name == "kata-vm-isolation" && output.runner_identity == "11111111-1111-1111-1111-111111111111" && output.volume_storage_class == "nexgile-runner-volumes" && length(split(",", output.host_pool_id)) == 2
    error_message = "The outputs name AKS's Kata class, the identity that pulls the image, the volumes' storage class and both pools."
  }
  assert {
    condition     = join(",", output.egress_ips) == "192.0.2.10,192.0.2.11" && output.runner_settings.runtime_class == "kata-vm-isolation" && !output.runner_settings.user_namespaces
    error_message = "The contract's outputs carry the runtime as Azure runs it."
  }
}

run "a_conformance_run_names_its_rules_and_says_conformance" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = azurerm_network_security_rule.runners["internet-out"].name == "nexgile-confab12cd-runners-internet-out" && azurerm_network_security_rule.runners["internet-out"].network_security_group_name == "nexgile-confab12cd-runner" && azurerm_kubernetes_cluster_node_pool.runners[0].tags["nexgile:env"] == "conformance"
    error_message = "A conformance run's names carry the run, and its pools say conformance."
  }
}

run "a_runtime_other_than_pod_sandboxing_is_refused" {
  command = plan
  variables {
    runtime = { isolation = "sandboxed-runtime", runtime_class = "gvisor", user_namespaces = true }
  }
  expect_failures = [azurerm_role_assignment.pull]
}

run "a_microvm_class_aks_does_not_have_is_refused" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "microvm", user_namespaces = false }
  }
  expect_failures = [azurerm_role_assignment.pull]
}

run "the_largest_general_purpose_size_is_accepted" {
  command = plan
  variables {
    host_size = "96-vcpu-384-gb"
  }

  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.runners[0].vm_size == "Standard_D96ds_v5"
    error_message = "96-vcpu-384-gb is a Standard_D96ds_v5."
  }
}

run "a_host_size_that_is_not_a_v5_size_is_refused" {
  command = plan
  variables {
    host_size = "6-vcpu-24-gb"
  }
  expect_failures = [azurerm_role_assignment.pull]
}

run "a_host_size_with_an_odd_memory_ratio_is_refused" {
  command = plan
  variables {
    host_size = "8-vcpu-20-gb"
  }
  expect_failures = [azurerm_role_assignment.pull]
}

run "a_memory_size_edsv5_does_not_come_in_is_refused" {
  command = plan
  variables {
    host_size = "96-vcpu-768-gb"
  }
  expect_failures = [azurerm_role_assignment.pull]
}

run "an_image_outside_azure_container_registry_is_refused" {
  command = plan
  variables {
    image_repository = "ghcr.io/nexgile/cloud-runner"
  }
  expect_failures = [azurerm_role_assignment.pull]
}

run "a_subnet_not_named_after_its_zone_is_refused" {
  command = plan
  variables {
    subnet_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/runners", "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-runner-2"]
  }
  expect_failures = [azurerm_role_assignment.pull]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
