# Azure implementation of the cluster module (OPS-02 M2, D2): an AKS cluster in
# the environment's resource group (nexgile-<env>).
#
# - The API server is projected into network/azure's delegated subnet
#   nexgile-<env>-aks-api (API Server VNet Integration), so it has a private
#   address in the network, and its public endpoint can be turned on and off
#   (api_allowed_cidrs) without rebuilding the cluster.
# - The cluster is network isolated: outbound type "none", and AKS's own images
#   come from an AKS-managed registry cache, so the private subnets keep their
#   deny-all outbound rule.
# - Microsoft Entra ID with Azure RBAC for Kubernetes; local accounts are off.
# - Kubernetes Secrets are encrypted with the data key (KMS), and the system
#   nodes' disks too (a disk encryption set).
# - Only a system pool, tainted CriticalAddonsOnly; api-service and runner-hosts
#   add their own pools.
# - Every pool's nodes run as the cluster's own kubelet identity, which may pull
#   from the environment's registry and nothing else.

data "azurerm_client_config" "current" {}

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  rg       = data.azurerm_resource_group.env.name
  location = data.azurerm_resource_group.env.location

  # The data key is kms/azure's versionless id: https://<vault>.vault.azure.net/keys/<name>.
  key_pattern = "^https://([a-z0-9-]{3,24})\\.vault\\.azure\\.net/keys/([A-Za-z0-9-]+)/?$"
  key_parts   = try(regex(local.key_pattern, var.kms_key_id), ["not-a-key-vault", "not-a-key"])

  # Subnet ids: /subscriptions/<s>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<vnet>/subnets/<name>.
  subnet_pattern = "^(/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Network/virtualNetworks/([^/]+)/subnets/)([^/]+)$"
  subnet_parts   = [for id in var.subnet_ids : try(regex(local.subnet_pattern, id), ["/not-a-subnet/", "not-a-network", "not-a-subnet"])]
  vnet_name      = local.subnet_parts[0][1]

  # network/azure names the API server's subnet; it is in the same network.
  api_subnet_name = "nexgile-${var.env}-aks-api"
  api_subnet_id   = "${local.subnet_parts[0][0]}${local.api_subnet_name}"

  # network/azure names each private subnet after its zone ("...-private-eastus2-1"),
  # and an Azure zone is the last character of that name.
  zones = distinct([for p in local.subnet_parts : substr(p[2], length(p[2]) - 1, 1)])

  # Pods (Azure CNI Overlay) and services take AKS's default ranges, outside
  # the network.
  pod_cidr     = "10.244.0.0/16"
  service_cidr = "10.0.0.0/16"

  # Each private range against each of those two: two ranges overlap when they
  # agree on the bits of the shorter prefix.
  overlaps = flatten([for s in data.azurerm_subnet.private : [for c in s.address_prefixes : [for r in [local.pod_cidr, local.service_cidr] : (
    cidrhost("${cidrhost(c, 0)}/${min(tonumber(split("/", c)[1]), tonumber(split("/", r)[1]))}", 0) ==
    cidrhost("${cidrhost(r, 0)}/${min(tonumber(split("/", c)[1]), tonumber(split("/", r)[1]))}", 0)
  )]]])

  # Identities are Microsoft Entra object ids (principal ids).
  guid = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
}

data "azurerm_key_vault" "data" {
  name                = local.key_parts[0]
  resource_group_name = local.rg

  lifecycle {
    precondition {
      condition     = can(regex(local.key_pattern, var.kms_key_id))
      error_message = "On Azure, kms_key_id is the data key's versionless id (https://<vault>.vault.azure.net/keys/<name>, the kms module's key_ids[\"data\"])."
    }
  }
}

# AKS's generally available KMS needs a key version. Each plan reads the
# current one, so after Key Vault rotates the key the next apply moves the
# cluster to the new version (the nightly drift check shows the change). The
# old version expires 30 days after the rotation (kms/azure), so that apply
# must come within those 30 days.
data "azurerm_key_vault_key" "data" {
  name         = local.key_parts[1]
  key_vault_id = data.azurerm_key_vault.data.id
}

data "azurerm_subnet" "private" {
  count                = length(var.subnet_ids)
  name                 = local.subnet_parts[count.index][2]
  virtual_network_name = local.vnet_name
  resource_group_name  = local.rg
}

data "azurerm_subnet" "api" {
  name                 = local.api_subnet_name
  virtual_network_name = local.vnet_name
  resource_group_name  = local.rg

  lifecycle {
    precondition {
      condition     = alltrue([for id in var.subnet_ids : can(regex(local.subnet_pattern, id))]) && length(distinct([for p in local.subnet_parts : p[1]])) == 1
      error_message = "On Azure, subnet_ids are the network module's private subnet ids, all in one virtual network."
    }
  }
}

# The control plane's identity: it joins the API server and the system nodes to
# their subnets and uses the data key for KMS.
resource "azurerm_user_assigned_identity" "control_plane" {
  name                = "${local.cluster_name}-aks"
  resource_group_name = local.rg
  location            = local.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "control_plane_subnets" {
  for_each             = { api = local.api_subnet_id, nodes = var.subnet_ids[0] }
  scope                = each.value
  role_definition_name = "Network Contributor"
  principal_id         = azurerm_user_assigned_identity.control_plane.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "control_plane_key" {
  scope                = data.azurerm_key_vault_key.data.resource_versionless_id
  role_definition_name = "Key Vault Crypto User"
  principal_id         = azurerm_user_assigned_identity.control_plane.principal_id
  principal_type       = "ServicePrincipal"
}

# The kubelets' identity, the cluster's own rather than one AKS makes, so the
# grant below names it: every pool pulls its images (api-service's and
# runner-hosts') from the environment's registry with it, and it gets nothing
# else. The grant is the cluster's because the pools share this identity and
# Azure refuses a second assignment of the same role. The environment applies
# the registry (registry/azure, found by its name) before the cluster.
resource "azurerm_user_assigned_identity" "kubelet" {
  name                = "${local.cluster_name}-aks-kubelet"
  resource_group_name = local.rg
  location            = local.location
  tags                = local.tags
}

# AKS's control plane gives the nodes the kubelets' identity (Microsoft's page
# for a pre-created kubelet identity).
resource "azurerm_role_assignment" "control_plane_kubelet" {
  scope                = azurerm_user_assigned_identity.kubelet.id
  role_definition_name = "Managed Identity Operator"
  principal_id         = azurerm_user_assigned_identity.control_plane.principal_id
  principal_type       = "ServicePrincipal"
}

locals {
  subscription_id = data.azurerm_client_config.current.subscription_id
  registry_id     = "/subscriptions/${local.subscription_id}/resourceGroups/${local.rg}/providers/Microsoft.ContainerRegistry/registries/nexgile${var.env}${substr(sha1(local.subscription_id), 0, 5)}"
}

resource "azurerm_role_assignment" "pull" {
  scope                = local.registry_id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.kubelet.principal_id
  principal_type       = "ServicePrincipal"
}

# The system nodes' disks are encrypted with the data key; the set follows the
# key's rotation itself, with an identity of its own.
resource "azurerm_user_assigned_identity" "disk_encryption" {
  name                = "${local.cluster_name}-aks-disks"
  resource_group_name = local.rg
  location            = local.location
  tags                = local.tags
}

resource "azurerm_disk_encryption_set" "nodes" {
  name                      = "${local.cluster_name}-aks-nodes"
  resource_group_name       = local.rg
  location                  = local.location
  key_vault_key_id          = var.kms_key_id
  auto_key_rotation_enabled = true
  encryption_type           = "EncryptionAtRestWithCustomerKey"
  tags                      = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.disk_encryption.id]
  }

  depends_on = [azurerm_role_assignment.disk_encryption_key]
}

resource "azurerm_role_assignment" "disk_encryption_key" {
  scope                = data.azurerm_key_vault_key.data.resource_versionless_id
  role_definition_name = "Key Vault Crypto Service Encryption User"
  principal_id         = azurerm_user_assigned_identity.disk_encryption.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_kubernetes_cluster" "this" {
  name                      = local.cluster_name
  resource_group_name       = local.rg
  location                  = local.location
  dns_prefix                = local.cluster_name
  node_resource_group       = "${local.rg}-aks-nodes"
  kubernetes_version        = var.kubernetes_version
  sku_tier                  = (var.env == "production" || startswith(var.env, "cust")) ? "Standard" : "Free"
  automatic_upgrade_channel = "patch"
  # A network-isolated cluster takes NodeImage or None.
  node_os_upgrade_channel           = "NodeImage"
  private_cluster_enabled           = length(var.api_allowed_cidrs) == 0
  local_account_disabled            = true
  role_based_access_control_enabled = true
  oidc_issuer_enabled               = true
  workload_identity_enabled         = true
  run_command_enabled               = false
  image_cleaner_enabled             = true
  image_cleaner_interval_hours      = 48
  disk_encryption_set_id            = azurerm_disk_encryption_set.nodes.id
  tags                              = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.control_plane.id]
  }

  kubelet_identity {
    client_id                 = azurerm_user_assigned_identity.kubelet.client_id
    object_id                 = azurerm_user_assigned_identity.kubelet.principal_id
    user_assigned_identity_id = azurerm_user_assigned_identity.kubelet.id
  }

  api_server_access_profile {
    virtual_network_integration_enabled = true
    subnet_id                           = local.api_subnet_id
    authorized_ip_ranges                = var.api_allowed_cidrs
  }

  azure_active_directory_role_based_access_control {
    azure_rbac_enabled = true
    tenant_id          = data.azurerm_client_config.current.tenant_id
  }

  # No internet egress: AKS's images come from a registry cache that AKS
  # manages, reached privately.
  bootstrap_profile {
    artifact_source = "Cache"
  }

  network_profile {
    network_plugin      = "azure"
    network_plugin_mode = "overlay"
    network_data_plane  = "cilium"
    network_policy      = "cilium"
    outbound_type       = "none"
    load_balancer_sku   = "standard"
    pod_cidr            = local.pod_cidr
    service_cidr        = local.service_cidr
    dns_service_ip      = cidrhost(local.service_cidr, 10)
  }

  # Node pools are api-service's and runner-hosts', never AKS's own choice.
  node_provisioning_profile {
    mode = "Manual"
  }

  key_management_service {
    key_vault_key_id         = data.azurerm_key_vault_key.data.id
    key_vault_id             = data.azurerm_key_vault.data.id
    key_vault_network_access = "Private"
  }

  # Mounts Key Vault entries as files (api-service, through workload identity),
  # never as Kubernetes Secrets.
  key_vault_secrets_provider {
    secret_rotation_enabled  = true
    secret_rotation_interval = "2m"
  }

  storage_profile {
    disk_driver_enabled         = true
    snapshot_controller_enabled = true
    blob_driver_enabled         = false
    file_driver_enabled         = false
  }

  default_node_pool {
    name                         = "system"
    vm_size                      = "Standard_D2ds_v5"
    os_sku                       = "AzureLinux"
    os_disk_type                 = "Managed"
    os_disk_size_gb              = 64
    vnet_subnet_id               = var.subnet_ids[0]
    zones                        = local.zones
    only_critical_addons_enabled = true
    auto_scaling_enabled         = true
    min_count                    = (var.env == "production" || startswith(var.env, "cust")) ? 2 : 1
    max_count                    = 4
    max_pods                     = 50
    temporary_name_for_rotation  = "systemtmp"
    node_labels                  = { "nexgile.com/host-pool" = "system" }
    tags                         = local.tags

    upgrade_settings {
      max_surge = "1"
    }
  }

  lifecycle {
    precondition {
      condition     = alltrue([for i in concat(var.admin_identities, var.deployer_identities) : can(regex(local.guid, i))])
      error_message = "On Azure, admin_identities and deployer_identities list Microsoft Entra object ids (ci-access's deploy_principal_id for the deploy identity)."
    }
    precondition {
      condition     = !anytrue(local.overlaps)
      error_message = "The network's range overlaps the pods' (10.244.0.0/16) or the services' (10.0.0.0/16) range on Azure; pick another cidr for the network module."
    }
  }

  depends_on = [
    azurerm_role_assignment.control_plane_subnets,
    azurerm_role_assignment.control_plane_key,
    azurerm_role_assignment.control_plane_kubelet,
  ]
}

# Paths in the private subnets' and the API server subnet's security groups,
# which network/azure closes at the lowest priority: the nodes reach the API
# server on 443 and 4443, the API server reaches the kubelets on 10250, Azure's
# load balancer probes the API server on 9988 (Microsoft's list for API Server
# VNet Integration), and nodes and pods reach each other inside the private
# subnets and the pods' range.
locals {
  private_ranges = flatten([for s in data.azurerm_subnet.private : s.address_prefixes])
  api_ranges     = data.azurerm_subnet.api.address_prefixes
  # postgres/azure takes priority 200 in the private group; the cluster takes 300 to 320.
  nsg_rules = {
    nodes-to-api-out   = { nsg = "private", priority = 300, direction = "Outbound", protocol = "Tcp", ports = ["443", "4443"], from = local.private_ranges, to = local.api_ranges }
    nodes-to-api-in    = { nsg = "aks-api", priority = 300, direction = "Inbound", protocol = "Tcp", ports = ["443", "4443"], from = local.private_ranges, to = local.api_ranges }
    api-to-kubelet-out = { nsg = "aks-api", priority = 310, direction = "Outbound", protocol = "Tcp", ports = ["10250"], from = local.api_ranges, to = local.private_ranges }
    api-to-kubelet-in  = { nsg = "private", priority = 310, direction = "Inbound", protocol = "Tcp", ports = ["10250"], from = local.api_ranges, to = local.private_ranges }
    lb-probe-in        = { nsg = "aks-api", priority = 320, direction = "Inbound", protocol = "Tcp", ports = ["9988"], from = ["AzureLoadBalancer"], to = local.api_ranges }
    cluster-out        = { nsg = "private", priority = 320, direction = "Outbound", protocol = "*", ports = ["*"], from = concat(local.private_ranges, [local.pod_cidr]), to = concat(local.private_ranges, [local.pod_cidr]) }
    cluster-in         = { nsg = "private", priority = 320, direction = "Inbound", protocol = "*", ports = ["*"], from = concat(local.private_ranges, [local.pod_cidr]), to = concat(local.private_ranges, [local.pod_cidr]) }
  }
}

resource "azurerm_network_security_rule" "cluster" {
  for_each                     = local.nsg_rules
  name                         = "${local.cluster_name}-${each.key}"
  resource_group_name          = local.rg
  network_security_group_name  = "nexgile-${var.env}-${each.value.nsg}"
  priority                     = each.value.priority
  direction                    = each.value.direction
  access                       = "Allow"
  protocol                     = each.value.protocol
  source_port_range            = "*"
  destination_port_range       = each.value.ports == ["*"] ? "*" : null
  destination_port_ranges      = each.value.ports == ["*"] ? null : each.value.ports
  source_address_prefix        = length(each.value.from) == 1 ? each.value.from[0] : null
  source_address_prefixes      = length(each.value.from) == 1 ? null : each.value.from
  destination_address_prefixes = each.value.to
}

# Admins get the whole cluster. The deploy identity gets only the namespaces
# of the api-service instances (an Azure role at a namespace's scope), and
# ci-access already lets it fetch the cluster's user credentials.
locals {
  access = merge(
    { for n, id in var.admin_identities : "admin-${n}" => { principal = id, scope = azurerm_kubernetes_cluster.this.id, role = "Azure Kubernetes Service RBAC Cluster Admin" } },
    { for n, id in var.admin_identities : "admin-${n}-credentials" => { principal = id, scope = azurerm_kubernetes_cluster.this.id, role = "Azure Kubernetes Service Cluster User Role" } },
    merge([for n, id in var.deployer_identities : {
      for ns in local.namespaces.services : "deployer-${n}-${ns}" => { principal = id, scope = "${azurerm_kubernetes_cluster.this.id}/namespaces/${ns}", role = "Azure Kubernetes Service RBAC Writer" }
    }]...),
  )
}

resource "azurerm_role_assignment" "access" {
  for_each             = local.access
  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = each.value.principal
}

locals {
  outputs = {
    cluster_id = azurerm_kubernetes_cluster.this.name
    # The CA and the server's address are public; azurerm marks the whole
    # kubeconfig sensitive.
    api_endpoint   = nonsensitive(azurerm_kubernetes_cluster.this.kube_config[0].host)
    ca_certificate = nonsensitive(azurerm_kubernetes_cluster.this.kube_config[0].cluster_ca_certificate)
  }
}
