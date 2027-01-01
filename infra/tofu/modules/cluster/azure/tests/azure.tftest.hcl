# Tests of the Azure cluster folder (OPS-02 M2) on a mocked provider: no
# subscription needed.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id       = "11111111-2222-3333-4444-555555555555"
      subscription_id = "00000000-0000-0000-0000-000000000000"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      location = "eastus2"
    }
  }
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nexgile-staging-ab12c"
    }
  }
  mock_data "azurerm_key_vault_key" {
    defaults = {
      id                      = "https://nexgile-staging-ab12c.vault.azure.net/keys/data/0123456789abcdef0123456789abcdef"
      version                 = "0123456789abcdef0123456789abcdef"
      resource_versionless_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nexgile-staging-ab12c/keys/data"
    }
  }
  # Every subnet looks like the first private one; runs that need each subnet's
  # own range override them.
  mock_data "azurerm_subnet" {
    defaults = {
      address_prefixes = ["10.20.0.0/20"]
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-aks"
      principal_id = "99999999-8888-7777-6666-555555555555"
    }
  }
  mock_resource "azurerm_disk_encryption_set" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Compute/diskEncryptionSets/nexgile-staging-aks-nodes"
    }
  }
  mock_resource "azurerm_kubernetes_cluster" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerService/managedClusters/nexgile-staging"
      kube_config = [{
        host                   = "https://nexgile-staging-1a2b3c4d.hcp.eastus2.azmk8s.io:443"
        cluster_ca_certificate = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t"
        client_certificate     = ""
        client_key             = ""
        password               = ""
        username               = "clusterUser_nexgile-staging_nexgile-staging"
      }]
    }
  }
}

variables {
  env                 = "staging"
  kubernetes_version  = "1.37"
  subnet_ids          = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-eastus2-1", "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-eastus2-2"]
  kms_key_id          = "https://nexgile-staging-ab12c.vault.azure.net/keys/data"
  admin_identities    = ["aaaaaaaa-0000-4000-8000-000000000001"]
  deployer_identities = ["dddddddd-0000-4000-8000-000000000002"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "a_cluster_with_only_its_system_pool" {
  command = plan

  assert {
    condition     = azurerm_kubernetes_cluster.this.name == "nexgile-staging" && azurerm_kubernetes_cluster.this.resource_group_name == "nexgile-staging" && azurerm_kubernetes_cluster.this.location == "eastus2" && azurerm_kubernetes_cluster.this.kubernetes_version == "1.37" && azurerm_kubernetes_cluster.this.automatic_upgrade_channel == "patch"
    error_message = "The cluster is nexgile-<env>, in the environment's resource group and region, on the version asked, with patches applied."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.default_node_pool).name == "system" && one(azurerm_kubernetes_cluster.this.default_node_pool).only_critical_addons_enabled && one(azurerm_kubernetes_cluster.this.default_node_pool).os_sku == "AzureLinux"
    error_message = "The only pool AKS makes is the system pool, tainted for AKS's own components."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.default_node_pool).vnet_subnet_id == var.subnet_ids[0] && one(azurerm_kubernetes_cluster.this.default_node_pool).zones == toset(["1", "2"])
    error_message = "The system nodes are in the first private subnet (an Azure subnet spans the region), spread over the subnets' zones."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.default_node_pool).min_count == 1 && one(azurerm_kubernetes_cluster.this.default_node_pool).max_count == 4 && one(azurerm_kubernetes_cluster.this.default_node_pool).node_labels["nexgile.com/host-pool"] == "system"
    error_message = "Staging's system pool runs one to four nodes."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.node_provisioning_profile).mode == "Manual" && azurerm_kubernetes_cluster.this.sku_tier == "Free" && azurerm_kubernetes_cluster.this.node_resource_group == "nexgile-staging-aks-nodes"
    error_message = "AKS adds no node pool of its own; staging takes the free tier."
  }
}

run "the_api_answers_only_inside_the_network_by_default" {
  command = plan

  assert {
    condition     = azurerm_kubernetes_cluster.this.private_cluster_enabled && one(azurerm_kubernetes_cluster.this.api_server_access_profile).virtual_network_integration_enabled && length(one(azurerm_kubernetes_cluster.this.api_server_access_profile).authorized_ip_ranges) == 0
    error_message = "Without api_allowed_cidrs the API server has only its address in the network."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.api_server_access_profile).subnet_id == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-aks-api"
    error_message = "The API server is in network/azure's delegated subnet, found next to the private subnets."
  }
  assert {
    condition     = azurerm_role_assignment.control_plane_subnets["api"].scope == one(azurerm_kubernetes_cluster.this.api_server_access_profile).subnet_id && azurerm_role_assignment.control_plane_subnets["nodes"].scope == var.subnet_ids[0] && alltrue([for r in azurerm_role_assignment.control_plane_subnets : r.role_definition_name == "Network Contributor" && r.principal_id == azurerm_user_assigned_identity.control_plane.principal_id])
    error_message = "The control plane's own identity may join the API server's subnet and the nodes' subnet, and nothing else in the network."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.identity).type == "UserAssigned" && one(azurerm_kubernetes_cluster.this.identity).identity_ids == toset([azurerm_user_assigned_identity.control_plane.id])
    error_message = "The cluster runs as its user-assigned control plane identity."
  }
}

run "an_engineer_address_opens_the_public_endpoint_to_it_alone" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.7/32"]
  }

  assert {
    condition     = !azurerm_kubernetes_cluster.this.private_cluster_enabled && one(azurerm_kubernetes_cluster.this.api_server_access_profile).authorized_ip_ranges == toset(["203.0.113.7/32"]) && one(azurerm_kubernetes_cluster.this.api_server_access_profile).virtual_network_integration_enabled
    error_message = "api_allowed_cidrs turns on the public endpoint for those ranges only, and the API server keeps its address in the network."
  }
}

run "nodes_have_no_internet_egress" {
  command = plan

  assert {
    condition     = one(azurerm_kubernetes_cluster.this.network_profile).outbound_type == "none" && one(azurerm_kubernetes_cluster.this.bootstrap_profile).artifact_source == "Cache"
    error_message = "A network-isolated cluster: no outbound path, and AKS's images come from its registry cache."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.this.node_os_upgrade_channel == "NodeImage"
    error_message = "A network-isolated cluster updates nodes by node image."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.network_profile).network_plugin == "azure" && one(azurerm_kubernetes_cluster.this.network_profile).network_plugin_mode == "overlay" && one(azurerm_kubernetes_cluster.this.network_profile).network_policy == "cilium" && one(azurerm_kubernetes_cluster.this.network_profile).network_data_plane == "cilium"
    error_message = "Azure CNI Overlay with Cilium, which enforces NetworkPolicy."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.network_profile).pod_cidr == "10.244.0.0/16" && one(azurerm_kubernetes_cluster.this.network_profile).service_cidr == "10.0.0.0/16" && one(azurerm_kubernetes_cluster.this.network_profile).dns_service_ip == "10.0.0.10"
    error_message = "Pods and services take AKS's default ranges, outside the network."
  }
}

run "secrets_and_disks_are_encrypted_with_the_data_key" {
  command = plan

  assert {
    condition     = one(azurerm_kubernetes_cluster.this.key_management_service).key_vault_key_id == "https://nexgile-staging-ab12c.vault.azure.net/keys/data/0123456789abcdef0123456789abcdef" && one(azurerm_kubernetes_cluster.this.key_management_service).key_vault_network_access == "Private"
    error_message = "Kubernetes Secrets are encrypted with the data key's current version, in a vault that stays private."
  }
  assert {
    condition     = azurerm_role_assignment.control_plane_key.role_definition_name == "Key Vault Crypto User" && azurerm_role_assignment.control_plane_key.scope == data.azurerm_key_vault_key.data.resource_versionless_id && azurerm_role_assignment.control_plane_key.principal_id == azurerm_user_assigned_identity.control_plane.principal_id
    error_message = "The control plane may use the data key, and only that key."
  }
  assert {
    condition     = azurerm_disk_encryption_set.nodes.key_vault_key_id == var.kms_key_id && azurerm_disk_encryption_set.nodes.auto_key_rotation_enabled && azurerm_kubernetes_cluster.this.disk_encryption_set_id == azurerm_disk_encryption_set.nodes.id
    error_message = "The nodes' disks are encrypted with the data key, following its rotation."
  }
  assert {
    condition     = azurerm_role_assignment.disk_encryption_key.role_definition_name == "Key Vault Crypto Service Encryption User" && azurerm_role_assignment.disk_encryption_key.scope == data.azurerm_key_vault_key.data.resource_versionless_id
    error_message = "The disk encryption set may wrap with the data key."
  }
}

run "only_microsoft_entra_identities_reach_the_api" {
  command = plan

  assert {
    condition     = azurerm_kubernetes_cluster.this.local_account_disabled && azurerm_kubernetes_cluster.this.role_based_access_control_enabled && one(azurerm_kubernetes_cluster.this.azure_active_directory_role_based_access_control).azure_rbac_enabled && one(azurerm_kubernetes_cluster.this.azure_active_directory_role_based_access_control).tenant_id == "11111111-2222-3333-4444-555555555555"
    error_message = "No local account: every request is a Microsoft Entra identity, authorised by Azure RBAC."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.this.workload_identity_enabled && azurerm_kubernetes_cluster.this.oidc_issuer_enabled && !azurerm_kubernetes_cluster.this.run_command_enabled
    error_message = "Pods use workload identity; nobody runs commands through Azure's run command."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster.this.key_vault_secrets_provider).secret_rotation_enabled && one(azurerm_kubernetes_cluster.this.storage_profile).disk_driver_enabled && one(azurerm_kubernetes_cluster.this.storage_profile).snapshot_controller_enabled && !one(azurerm_kubernetes_cluster.this.storage_profile).file_driver_enabled
    error_message = "Key Vault entries are mounted as files; disks and snapshots are on (OPS-11), file shares off."
  }
}

run "the_security_groups_open_only_the_cluster_s_paths" {
  command = plan

  override_data {
    target = data.azurerm_subnet.private[0]
    values = { address_prefixes = ["10.20.0.0/20"] }
  }

  override_data {
    target = data.azurerm_subnet.private[1]
    values = { address_prefixes = ["10.20.16.0/20"] }
  }

  override_data {
    target = data.azurerm_subnet.api
    values = { address_prefixes = ["10.20.240.0/28"] }
  }

  assert {
    condition     = azurerm_network_security_rule.cluster["nodes-to-api-out"].network_security_group_name == "nexgile-staging-private" && azurerm_network_security_rule.cluster["nodes-to-api-out"].destination_port_ranges == toset(["443", "4443"]) && azurerm_network_security_rule.cluster["nodes-to-api-out"].destination_address_prefixes == toset(["10.20.240.0/28"]) && azurerm_network_security_rule.cluster["nodes-to-api-out"].source_address_prefixes == toset(["10.20.0.0/20", "10.20.16.0/20"])
    error_message = "The nodes reach the API server's subnet on 443 and 4443."
  }
  assert {
    condition     = azurerm_network_security_rule.cluster["api-to-kubelet-in"].network_security_group_name == "nexgile-staging-private" && azurerm_network_security_rule.cluster["api-to-kubelet-in"].destination_port_ranges == toset(["10250"]) && azurerm_network_security_rule.cluster["api-to-kubelet-in"].source_address_prefix == "10.20.240.0/28"
    error_message = "The API server reaches the kubelets on 10250."
  }
  assert {
    condition     = azurerm_network_security_rule.cluster["lb-probe-in"].network_security_group_name == "nexgile-staging-aks-api" && azurerm_network_security_rule.cluster["lb-probe-in"].source_address_prefix == "AzureLoadBalancer" && azurerm_network_security_rule.cluster["lb-probe-in"].destination_port_ranges == toset(["9988"])
    error_message = "Azure's load balancer probes the API server on 9988."
  }
  assert {
    condition     = azurerm_network_security_rule.cluster["cluster-out"].destination_address_prefixes == toset(["10.20.0.0/20", "10.20.16.0/20", "10.244.0.0/16"]) && azurerm_network_security_rule.cluster["cluster-out"].destination_port_range == "*"
    error_message = "Nodes and pods reach each other inside the private subnets and the pods' range, and nothing outside it."
  }
  assert {
    condition     = alltrue([for r in azurerm_network_security_rule.cluster : r.access == "Allow" && r.priority >= 300 && r.priority < 4096 && !contains(concat(tolist(coalesce(r.destination_address_prefixes, [])), [coalesce(r.destination_address_prefix, "-")]), "*") && !contains(concat(tolist(coalesce(r.destination_address_prefixes, [])), [coalesce(r.destination_address_prefix, "-")]), "Internet")])
    error_message = "Every rule allows a named range ahead of the deny-all rule, in its own band after postgres's 200, and none opens the internet."
  }
  assert {
    condition     = length(distinct([for r in azurerm_network_security_rule.cluster : "${r.network_security_group_name}/${r.direction}/${r.priority}"])) == length(azurerm_network_security_rule.cluster)
    error_message = "No two rules share a group, a direction and a priority."
  }
}

run "admins_get_the_cluster_and_the_deploy_identity_only_its_namespaces" {
  command = apply

  assert {
    condition     = azurerm_role_assignment.access["admin-0"].role_definition_name == "Azure Kubernetes Service RBAC Cluster Admin" && azurerm_role_assignment.access["admin-0"].scope == azurerm_kubernetes_cluster.this.id && azurerm_role_assignment.access["admin-0-credentials"].role_definition_name == "Azure Kubernetes Service Cluster User Role"
    error_message = "admin_identities get the whole cluster and its credentials."
  }
  assert {
    condition     = azurerm_role_assignment.access["deployer-0-nexgile-platform-api"].role_definition_name == "Azure Kubernetes Service RBAC Writer" && azurerm_role_assignment.access["deployer-0-nexgile-platform-api"].scope == "${azurerm_kubernetes_cluster.this.id}/namespaces/nexgile-platform-api" && azurerm_role_assignment.access["deployer-0-nexgile-platform-api"].principal_id == "dddddddd-0000-4000-8000-000000000002"
    error_message = "The deploy identity may change the api-service namespaces, at their scope."
  }
  assert {
    condition     = length([for k, a in azurerm_role_assignment.access : k if a.principal_id == "dddddddd-0000-4000-8000-000000000002"]) == 1 && length([for a in azurerm_role_assignment.access : a if strcontains(a.scope, "nexgile-runners")]) == 0
    error_message = "The deploy identity has nothing else, and nobody gets a role on the runners' namespace here."
  }
}

run "production_takes_the_paid_tier_and_keeps_two_system_nodes" {
  command = plan
  variables {
    env = "production"
  }

  assert {
    condition     = azurerm_kubernetes_cluster.this.sku_tier == "Standard" && one(azurerm_kubernetes_cluster.this.default_node_pool).min_count == 2
    error_message = "Production has AKS's uptime SLA and at least two system nodes."
  }
}

run "a_customer_s_takes_the_paid_tier_too" {
  command = plan
  variables {
    env = "custshop1"
  }

  assert {
    condition     = azurerm_kubernetes_cluster.this.sku_tier == "Standard" && one(azurerm_kubernetes_cluster.this.default_node_pool).min_count == 2
    error_message = "A customer's cluster has AKS's uptime SLA and at least two system nodes."
  }
}

run "an_identity_that_is_not_an_object_id_is_refused" {
  command = plan
  variables {
    deployer_identities = ["nexgile-staging-deploy"]
  }
  expect_failures = [azurerm_kubernetes_cluster.this]
}

run "a_key_that_is_not_a_key_vault_key_is_refused" {
  command = plan
  variables {
    kms_key_id = "https://nexgile-staging-ab12c.vault.azure.net/keys/data/0123456789abcdef0123456789abcdef"
  }
  expect_failures = [data.azurerm_key_vault.data]
}

run "subnets_of_two_networks_are_refused" {
  command = plan
  variables {
    subnet_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-eastus2-1", "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/other/subnets/nexgile-staging-private-eastus2-2"]
  }
  expect_failures = [data.azurerm_subnet.api]
}

run "a_network_on_the_pods_range_is_refused" {
  command = plan
  override_data {
    target = data.azurerm_subnet.private[0]
    values = { address_prefixes = ["10.244.0.0/20"] }
  }
  expect_failures = [azurerm_kubernetes_cluster.this]
}

run "a_subnet_inside_the_pods_range_is_refused_wherever_it_starts" {
  command = plan
  override_data {
    target = data.azurerm_subnet.private[1]
    values = { address_prefixes = ["10.244.16.0/20"] }
  }
  expect_failures = [azurerm_kubernetes_cluster.this]
}

run "a_subnet_inside_the_services_range_is_refused" {
  command = plan
  override_data {
    target = data.azurerm_subnet.private[0]
    values = { address_prefixes = ["10.0.128.0/20"] }
  }
  expect_failures = [azurerm_kubernetes_cluster.this]
}

run "a_network_around_the_services_range_is_refused" {
  command = plan
  override_data {
    target = data.azurerm_subnet.private[0]
    values = { address_prefixes = ["10.0.0.0/8"] }
  }
  expect_failures = [azurerm_kubernetes_cluster.this]
}

run "a_subnet_next_to_the_pods_range_is_accepted" {
  command = plan
  override_data {
    target = data.azurerm_subnet.private[0]
    values = { address_prefixes = ["10.243.240.0/20"] }
  }
  override_data {
    target = data.azurerm_subnet.private[1]
    values = { address_prefixes = ["10.245.0.0/20"] }
  }
  assert {
    condition     = azurerm_kubernetes_cluster.this.network_profile[0].pod_cidr == "10.244.0.0/16"
    error_message = "Ranges that only touch the pods' range plan."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.cluster_id == "nexgile-staging" && output.api_endpoint == "https://nexgile-staging-1a2b3c4d.hcp.eastus2.azmk8s.io:443" && output.ca_certificate == "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t"
    error_message = "The outputs are the cluster's name, its API address and its CA from AKS."
  }
  assert {
    condition     = output.namespaces.runners == "nexgile-runners" && output.namespaces.services == tolist(["nexgile-platform-api"])
    error_message = "The namespaces come from the contract."
  }
}

run "the_kubelet_pulls_from_the_environment_s_registry_alone" {
  command = apply

  override_resource {
    target = azurerm_user_assigned_identity.kubelet
    values = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-aks-kubelet"
      client_id    = "cccccccc-0000-4000-8000-000000000001"
      principal_id = "cccccccc-0000-4000-8000-000000000002"
    }
  }

  assert {
    condition     = azurerm_user_assigned_identity.kubelet.name == "nexgile-staging-aks-kubelet" && one(azurerm_kubernetes_cluster.this.kubelet_identity).user_assigned_identity_id == azurerm_user_assigned_identity.kubelet.id && one(azurerm_kubernetes_cluster.this.kubelet_identity).client_id == "cccccccc-0000-4000-8000-000000000001" && one(azurerm_kubernetes_cluster.this.kubelet_identity).object_id == "cccccccc-0000-4000-8000-000000000002"
    error_message = "The nodes run as the cluster's own kubelet identity, not one AKS makes in the node resource group."
  }
  assert {
    condition     = azurerm_role_assignment.control_plane_kubelet.role_definition_name == "Managed Identity Operator" && azurerm_role_assignment.control_plane_kubelet.scope == azurerm_user_assigned_identity.kubelet.id && azurerm_role_assignment.control_plane_kubelet.principal_id == "99999999-8888-7777-6666-555555555555"
    error_message = "The control plane may hand the kubelet identity to the nodes, and nothing more."
  }
  assert {
    condition     = azurerm_role_assignment.pull.role_definition_name == "AcrPull" && azurerm_role_assignment.pull.principal_id == "cccccccc-0000-4000-8000-000000000002"
    error_message = "The kubelet identity, which every pool shares, gets AcrPull once, in the cluster."
  }
  assert {
    condition     = azurerm_role_assignment.pull.scope == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerRegistry/registries/nexgilestaging${substr(sha1("00000000-0000-0000-0000-000000000000"), 0, 5)}"
    error_message = "The grant is on registry/azure's registry (nexgile<env><five characters of the subscription>), nothing wider."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
