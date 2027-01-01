# Azure implementation of the runner-hosts module (OPS-17 step 2, D2): the
# runners' node pools on the environment's AKS cluster. Each runner pod runs in
# AKS Pod Sandboxing (generally available), a Kata Containers VM per pod with
# its own kernel, on Azure Linux nodes of a generation 2 size with nested
# virtualization; AKS adds the runtime class kata-vm-isolation. One pool per
# runner subnet, each in that subnet's zone, with the contract's taint, so no
# other workload shares a host with a runner. Workspace volumes are Azure Disks
# encrypted with the data key through the cluster's disk encryption set. The
# NetworkPolicy (Cilium) and the runner subnets' security group render the
# contract's network_rules.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

data "azurerm_kubernetes_cluster" "this" {
  name                = var.cluster_id
  resource_group_name = local.rg
}

# The private subnets (one per zone, like the runner subnets), where the
# cluster's other pools run, and the API server's subnet, all in the runners'
# network (network/azure).
data "azurerm_subnet" "private" {
  count                = local.pools
  name                 = "nexgile-${var.env}-private-${local.zones[count.index]}"
  virtual_network_name = local.subnet_parts[0][1]
  resource_group_name  = local.rg
}

data "azurerm_subnet" "api" {
  name                 = "nexgile-${var.env}-aks-api"
  virtual_network_name = local.subnet_parts[0][1]
  resource_group_name  = local.rg
}

locals {
  rg = data.azurerm_resource_group.env.name

  # Subnet ids: /subscriptions/<s>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<vnet>/subnets/<name>.
  subnet_pattern = "^(/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Network/virtualNetworks/([^/]+)/subnets/)([^/]+)$"
  subnet_parts   = [for id in var.subnet_ids : try(regex(local.subnet_pattern, id), ["/not-a-subnet/", "not-a-network", "not-a-subnet"])]
  # network/azure names each runner subnet after its zone ("...-runner-1"),
  # and an Azure zone is the last character of that name.
  zones = [for p in local.subnet_parts : substr(p[2], length(p[2]) - 1, 1)]

  # host_size as a generation 2 size with nested virtualization: Ddsv5 (4 GB a
  # vCPU) or Edsv5 (8 GB a vCPU, up to 64 vCPUs: E96ds_v5 has 672 GiB), with a
  # local temporary disk.
  host       = regex("^([0-9]+)-vcpu-([0-9]+)-gb$", var.host_size)
  host_vcpus = tonumber(local.host[0])
  host_gib   = tonumber(local.host[1])
  families   = { 4 = "D", 8 = "E" }
  vcpus      = { 4 = [2, 4, 8, 16, 32, 48, 64, 96], 8 = [2, 4, 8, 16, 32, 48, 64] }
  gib_a_vcpu = local.host_gib % local.host_vcpus == 0 ? tostring(local.host_gib / local.host_vcpus) : "none"
  vm_size    = format("Standard_%s%dds_v5", lookup(local.families, local.gib_a_vcpu, "D"), local.host_vcpus)

  # Each pool takes its share of min_hosts and max_hosts, rounded up.
  pools          = length(var.subnet_ids)
  pool_min       = ceil(var.min_hosts / local.pools)
  pool_max       = ceil(var.max_hosts / local.pools)
  max_pods       = 32
  label          = local.runner_settings.host_pool_label
  pod_cidr       = one(data.azurerm_kubernetes_cluster.this.network_profile).pod_cidr
  svc_cidr       = one(data.azurerm_kubernetes_cluster.this.network_profile).service_cidr
  runner_ranges  = var.subnet_cidrs
  private_ranges = flatten([for s in data.azurerm_subnet.private : s.address_prefixes])
  api_ranges     = data.azurerm_subnet.api.address_prefixes

  platform_namespace = "nexgile-platform-api"
  platform_labels    = { "app.kubernetes.io/name" = "nexgile-platform-api" }
  runner_labels      = { "app.kubernetes.io/name" = "nexgile-runner" }
  gateway_labels     = { "app.kubernetes.io/name" = "nexgile-egress-gateway" }

  # Refused to the egress gateway besides the contract's ranges: every pod
  # (Azure CNI Overlay gives all of them one range, other runners included),
  # the cluster's services, and 168.63.129.16, a public address where a machine
  # on Azure gets its settings and certificates.
  gateway_denied = distinct(concat(
    [for c in local.network_rules.egress_denied_cidrs : c if !strcontains(c, ":")],
    [local.pod_cidr, local.svc_cidr, "168.63.129.16/32"],
  ))
}

# ── Network: the runner subnets' security group ─────────────────────────────
# network/azure closes nexgile-<env>-runner, like the private subnets' group,
# both ways at the lowest priority. Pods have addresses of the cluster's pod
# range, which Azure CNI Overlay routes as they are, so the groups see them:
# Microsoft's list for Overlay asks for every port between the cluster's node
# subnets, from them to the pod range, and within the pod range. Tenant code
# never has a node's address (each runner pod has its own kernel in a Kata
# VM), and the NetworkPolicy narrows what a runner pod may reach.
locals {
  nodes_and_pods = concat(local.runner_ranges, [local.pod_cidr])
  # cluster/azure takes 300 to 320 in the private and API server groups.
  nsg_rules = {
    cluster-in       = { nsg = "runner", priority = 300, direction = "Inbound", protocol = "*", ports = ["*"], from = concat(local.nodes_and_pods, local.private_ranges), to = local.nodes_and_pods }
    cluster-out      = { nsg = "runner", priority = 300, direction = "Outbound", protocol = "*", ports = ["*"], from = local.nodes_and_pods, to = concat(local.nodes_and_pods, local.private_ranges) }
    private-in       = { nsg = "private", priority = 330, direction = "Inbound", protocol = "*", ports = ["*"], from = local.runner_ranges, to = concat(local.private_ranges, [local.pod_cidr]) }
    private-out      = { nsg = "private", priority = 330, direction = "Outbound", protocol = "*", ports = ["*"], from = concat(local.private_ranges, [local.pod_cidr]), to = local.runner_ranges }
    nodes-to-api     = { nsg = "runner", priority = 310, direction = "Outbound", protocol = "Tcp", ports = ["443", "4443"], from = local.runner_ranges, to = local.api_ranges }
    api-from-nodes   = { nsg = "aks-api", priority = 330, direction = "Inbound", protocol = "Tcp", ports = ["443", "4443"], from = local.runner_ranges, to = local.api_ranges }
    api-to-kubelet   = { nsg = "aks-api", priority = 340, direction = "Outbound", protocol = "Tcp", ports = ["10250"], from = local.api_ranges, to = local.runner_ranges }
    kubelet-from-api = { nsg = "runner", priority = 310, direction = "Inbound", protocol = "Tcp", ports = ["10250"], from = local.api_ranges, to = local.runner_ranges }
    # Out through the zone's NAT gateway on 80 and 443 only: the runner image
    # from the registry, and the egress gateway's allow-listed hosts (RUN-09).
    # AKS's own images come from its registry cache (cluster/azure).
    internet-out = { nsg = "runner", priority = 320, direction = "Outbound", protocol = "Tcp", ports = ["80", "443"], from = local.nodes_and_pods, to = ["Internet"] }
  }
}

resource "azurerm_network_security_rule" "runners" {
  for_each                     = local.nsg_rules
  name                         = "nexgile-${var.env}-runners-${each.key}"
  resource_group_name          = local.rg
  network_security_group_name  = "nexgile-${var.env}-${each.value.nsg}"
  priority                     = each.value.priority
  direction                    = each.value.direction
  access                       = "Allow"
  protocol                     = each.value.protocol
  source_port_range            = "*"
  destination_port_range       = contains(each.value.ports, "*") ? "*" : null
  destination_port_ranges      = contains(each.value.ports, "*") ? null : each.value.ports
  source_address_prefixes      = each.value.from
  destination_address_prefix   = contains(each.value.to, "Internet") ? "Internet" : null
  destination_address_prefixes = contains(each.value.to, "Internet") ? null : each.value.to
}

# ── Pulling the runner image ────────────────────────────────────────────────
# The cluster's kubelet identity, which every pool shares, pulls the runner
# image: cluster/azure grants it AcrPull on the environment's registry (Azure
# refuses a second assignment of the same role). Runner pods get no Azure
# identity.

# ── The node pools ──────────────────────────────────────────────────────────

resource "azurerm_kubernetes_cluster_node_pool" "runners" {
  count                       = local.pools
  name                        = "runners${count.index + 1}"
  kubernetes_cluster_id       = data.azurerm_kubernetes_cluster.this.id
  mode                        = "User"
  vm_size                     = local.vm_size
  os_sku                      = "AzureLinux"
  workload_runtime            = "KataVmIsolation"
  os_disk_type                = "Managed"
  os_disk_size_gb             = 128
  vnet_subnet_id              = var.subnet_ids[count.index]
  zones                       = [local.zones[count.index]]
  auto_scaling_enabled        = true
  min_count                   = local.pool_min
  max_count                   = local.pool_max
  max_pods                    = local.max_pods
  node_public_ip_enabled      = false
  temporary_name_for_rotation = "runtmp${count.index + 1}"
  node_labels                 = { (local.label.key) = local.label.value }
  node_taints                 = ["${local.label.key}=${local.label.value}:NoSchedule"]
  tags                        = local.tags

  kubelet_config {
    pod_max_pid = max([for c in values(var.resource_classes) : c.pids]...)
  }

  upgrade_settings {
    max_surge = "1"
  }

  lifecycle {
    precondition {
      condition     = var.runtime.isolation == "microvm" && var.runtime.runtime_class == "kata-vm-isolation" && !var.runtime.user_namespaces
      error_message = "On Azure, runners run in AKS Pod Sandboxing: runtime = { isolation = \"microvm\", runtime_class = \"kata-vm-isolation\", user_namespaces = false }. Each pod has its own kernel in a Kata VM (#570)."
    }
    precondition {
      condition     = !var.runtime.guest_user_namespaces
      error_message = "On Azure, runtime.guest_user_namespaces is not offered: the privileged init container it adds was tried in AWS's Nitro Sandbox alone (#437)."
    }
    precondition {
      condition     = contains(lookup(local.vcpus, local.gib_a_vcpu, []), local.host_vcpus)
      error_message = "On Azure, host_size must be a Ddsv5 or Edsv5 size (generation 2, nested virtualization): 2, 4, 8, 16, 32, 48, 64 or 96 vCPUs with 4 GB a vCPU, or up to 64 with 8 GB, for example 8-vcpu-32-gb."
    }
    precondition {
      condition     = can(regex("^[a-z0-9]{5,50}\\.azurecr\\.io/", var.image_repository))
      error_message = "On Azure, image_repository is a repository of the environment's registry, <name>.azurecr.io/<repository>."
    }
    precondition {
      condition     = alltrue([for id in var.subnet_ids : can(regex(local.subnet_pattern, id))]) && length(distinct([for p in local.subnet_parts : p[1]])) == 1 && alltrue([for z in local.zones : contains(["1", "2", "3"], z)])
      error_message = "On Azure, subnet_ids are network/azure's runner subnets (named after their zone), all in one virtual network."
    }
  }
}

# ── Workspace volumes ───────────────────────────────────────────────────────

resource "kubernetes_storage_class_v1" "volumes" {
  metadata {
    name = "nexgile-runner-volumes"
  }
  storage_provisioner    = "disk.csi.azure.com"
  reclaim_policy         = "Retain"
  volume_binding_mode    = "WaitForFirstConsumer"
  allow_volume_expansion = true
  parameters = {
    skuName             = "Premium_LRS"
    diskEncryptionSetID = data.azurerm_kubernetes_cluster.this.disk_encryption_set_id
    diskEncryptionType  = "EncryptionAtRestWithCustomerKey"
  }
}

resource "kubernetes_manifest" "snapshot_class" {
  manifest = {
    apiVersion     = "snapshot.storage.k8s.io/v1"
    kind           = "VolumeSnapshotClass"
    metadata       = { name = "nexgile-runner-volumes" }
    driver         = "disk.csi.azure.com"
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
# platform's subnets, other runners, and on Azure every pod and the cluster's
# services), and the cluster's DNS. In: no rule here, so every gateway is
# closed to ingress. NetworkPolicies add up, so a rule letting runners in here
# would let every runner into every workspace's gateway; platform-api's
# kubernetes binding instead creates one policy per workspace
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
    host_pool_id         = join(",", azurerm_kubernetes_cluster_node_pool.runners[*].id)
    runtime_class_name   = var.runtime.runtime_class
    runner_identity      = one(data.azurerm_kubernetes_cluster.this.kubelet_identity).object_id
    volume_storage_class = kubernetes_storage_class_v1.volumes.metadata[0].name
  }
}
