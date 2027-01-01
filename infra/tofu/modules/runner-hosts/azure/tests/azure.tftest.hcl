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
    condition     = join(",", one(kubernetes_network_policy_v1.runners.spec).policy_types) == "Ingress,Egress" && length(one(kubernetes_network_policy_v1.runners.spec).egress) == 2 && alltrue([for e in one(kubernetes_network_policy_v1.runners.spec).egress : alltrue([for p in e.ports : p.port != "53"])]) && length(one(kubernetes_network_policy_v1.runners.spec).ingress) == 1
    error_message = "Runners take traffic from platform-api alone, and reach the gateway and platform-api's internal listener alone: no DNS, since runner pods have no resolver."
  }
  assert {
    condition = toset(one(one(one(kubernetes_network_policy_v1.gateway.spec).egress[0].to).ip_block).except) == toset([
      "169.254.0.0/16", "10.20.0.0/20", "10.20.16.0/20", "10.20.96.0/22", "10.20.100.0/22", "10.244.0.0/16", "10.0.0.0/16", "168.63.129.16/32",
    ])
    error_message = "The gateway never reaches link-local and metadata, the private and runner subnets, any pod (other runners included), the cluster's services, or the place where a machine on Azure gets its certificates."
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
    condition     = kubernetes_cluster_role_v1.runner_runtime_class.rule[0].resource_names == tolist(["kata-vm-isolation"])
    error_message = "Only the runner pods' own RuntimeClass (runtime.runtime_class, AKS's Kata class)."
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

# The privileged init container of runtime.guest_user_namespaces was tried in
# AWS's Nitro Sandbox alone (#437).
run "guest_user_namespaces_are_refused_on_this_cloud" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "kata-vm-isolation", user_namespaces = false, guest_user_namespaces = true }
  }
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
}

run "a_runtime_other_than_pod_sandboxing_is_refused" {
  command = plan
  variables {
    runtime = { isolation = "sandboxed-runtime", runtime_class = "gvisor", user_namespaces = true }
  }
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
}

run "a_microvm_class_aks_does_not_have_is_refused" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "microvm", user_namespaces = false }
  }
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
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
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
}

run "a_host_size_with_an_odd_memory_ratio_is_refused" {
  command = plan
  variables {
    host_size = "8-vcpu-20-gb"
  }
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
}

run "a_memory_size_edsv5_does_not_come_in_is_refused" {
  command = plan
  variables {
    host_size = "96-vcpu-768-gb"
  }
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
}

run "an_image_outside_azure_container_registry_is_refused" {
  command = plan
  variables {
    image_repository = "ghcr.io/nexgile/cloud-runner"
  }
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
}

run "a_subnet_not_named_after_its_zone_is_refused" {
  command = plan
  variables {
    subnet_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/runners", "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-runner-2"]
  }
  expect_failures = [azurerm_kubernetes_cluster_node_pool.runners]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
