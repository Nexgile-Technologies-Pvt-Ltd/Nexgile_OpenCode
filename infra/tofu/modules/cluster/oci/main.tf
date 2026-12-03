# Oracle Cloud implementation of the cluster module (OPS-02 M2, D2): an OKE
# enhanced cluster, nexgile-<env>, in the environment's compartment (var.oci).
#
# - The Kubernetes API has a private endpoint in the first private subnet and
#   never a public address. OKE gives an endpoint a public address only in a
#   public subnet, which this module is not given, and moving the endpoint to
#   another subnet means a new cluster; so api_allowed_cidrs is refused here,
#   and engineers reach the API through OCI Bastion port-forwarding sessions,
#   which are short-lived and logged.
# - VCN-native pod networking: pods take addresses in the private subnets.
#   Three network security groups (the API endpoint, the nodes, the pods) open
#   only the paths Oracle lists for it, and nothing reaches the internet: the
#   cluster reaches Oracle's services (OKE, the registry, Object Storage, Vault)
#   through the network's service gateway.
# - Kubernetes Secrets are encrypted with the data key, and so are the system
#   nodes' boot volumes, which are also encrypted in transit.
# - Only a system pool, labelled nexgile.com/host-pool=system (OKE node pools
#   take no taints); api-service and runner-hosts add their own pools, which
#   they taint.
# - Access is OCI IAM, which OKE asks before Kubernetes RBAC: the admin groups
#   may manage the compartment's clusters, which makes them cluster-admin, and
#   the deploy identity may only use them (fetch its credentials). Its rights
#   in the services' namespaces are Kubernetes role bindings, which api-service
#   makes with each namespace, as on Google Cloud.

locals {
  # Empty without var.oci, so the version lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  tenancy     = try(var.oci.tenancy_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }

  # OKE names versions v<major>.<minor>.<patch>: the cluster runs the newest
  # patch of the contract's minor version, so an apply after Oracle publishes
  # a patch upgrades the control plane, and then the system nodes.
  version_pattern = "^v${replace(var.kubernetes_version, ".", "\\.")}\\.([0-9]+)$"
  patches         = [for v in data.oci_containerengine_cluster_option.all.kubernetes_versions : tonumber(regex(local.version_pattern, v)[0]) if can(regex(local.version_pattern, v))]
  version         = length(local.patches) > 0 ? "v${var.kubernetes_version}.${max(local.patches...)}" : ""

  # The system nodes run Oracle's newest Oracle Linux image for that version
  # ("Oracle-Linux-8.10-2026.11.20-0-OKE-1.37.2-912"), never a GPU or Arm one.
  image_pattern = "^Oracle-Linux-[0-9.]+-([0-9]{4}\\.[0-9]{2}\\.[0-9]{2}-[0-9]+)-OKE-${replace(trimprefix(local.version, "v"), ".", "\\.")}-[0-9]+$"
  images = {
    for s in data.oci_containerengine_node_pool_option.system.sources :
    "${regex(local.image_pattern, s.source_name)[0]} ${s.source_name}" => s.image_id
    if s.source_type == "IMAGE" && can(regex(local.image_pattern, s.source_name))
  }
  image = length(local.images) > 0 ? local.images[reverse(sort(keys(local.images)))[0]] : ""

  # Services take OKE's default range, which must be outside the network.
  service_cidr = "10.96.0.0/16"
  # Two ranges overlap when they agree on the bits of the shorter prefix.
  overlaps = [for s in data.oci_core_subnet.private : (
    cidrhost("${cidrhost(s.cidr_block, 0)}/${min(tonumber(split("/", s.cidr_block)[1]), tonumber(split("/", local.service_cidr)[1]))}", 0) ==
    cidrhost("${cidrhost(local.service_cidr, 0)}/${min(tonumber(split("/", s.cidr_block)[1]), tonumber(split("/", local.service_cidr)[1]))}", 0)
  )]

  subnet_pattern = "^ocid1\\.subnet\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  key_pattern    = "^ocid1\\.key\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+\\.[a-z0-9]+$"
  # OCI policies name groups, never users: identities are group or dynamic
  # group OCIDs.
  identity_pattern  = "^ocid1\\.(group|dynamicgroup)\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  admin_subjects    = [for i in var.admin_identities : "${startswith(i, "ocid1.dynamicgroup.") ? "dynamic-group" : "group"} id ${i}"]
  deployer_subjects = [for i in var.deployer_identities : "${startswith(i, "ocid1.dynamicgroup.") ? "dynamic-group" : "group"} id ${i}"]
}

data "oci_containerengine_cluster_option" "all" {
  cluster_option_id = "all"
  compartment_id    = local.compartment

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
  }
}

data "oci_containerengine_node_pool_option" "system" {
  node_pool_option_id   = "all"
  compartment_id        = local.compartment
  node_pool_k8s_version = local.version
}

data "oci_identity_availability_domains" "all" {
  compartment_id = local.tenancy
}

data "oci_core_services" "all" {
  filter {
    name   = "name"
    values = ["All .* Services In Oracle Services Network"]
    regex  = true
  }
}

data "oci_core_subnet" "private" {
  count     = length(var.subnet_ids)
  subnet_id = var.subnet_ids[count.index]

  lifecycle {
    precondition {
      condition     = can(regex(local.subnet_pattern, var.subnet_ids[count.index]))
      error_message = "On Oracle Cloud, subnet_ids lists subnet OCIDs (the network module's private_subnet_ids)."
    }
  }
}

# OKE (the cluster's own principal) encrypts Secrets with the data key; Block
# Volume and the node pools' principal encrypt the boot volumes with it. These
# are Oracle's statements, each limited to the data key.
resource "oci_identity_policy" "keys" {
  compartment_id = local.compartment
  name           = "${local.cluster_name}-cluster-keys"
  description    = "nexgile ${var.env}: OKE encrypts the cluster's Secrets and its nodes' boot volumes with the data key (OPS-02 cluster)."
  freeform_tags  = local.freeform
  statements = [
    "Allow any-user to use keys in compartment id ${local.compartment} where ALL {request.principal.type = 'cluster', target.key.id = '${var.kms_key_id}'}",
    "Allow service blockstorage to use keys in compartment id ${local.compartment} where target.key.id = '${var.kms_key_id}'",
    "Allow any-user to use key-delegates in compartment id ${local.compartment} where ALL {request.principal.type = 'nodepool', target.key.id = '${var.kms_key_id}'}",
  ]
}

# Admin groups: everything on the compartment's clusters (OKE's IAM check
# passes them before RBAC, as cluster-admin), and reading the data key, which
# whoever creates a node pool with encrypted boot volumes needs. The deploy
# identity: its credentials only.
resource "oci_identity_policy" "access" {
  compartment_id = local.compartment
  name           = "${local.cluster_name}-cluster-access"
  description    = "nexgile ${var.env}: who may reach ${local.cluster_name} (OPS-02 cluster)."
  freeform_tags  = local.freeform
  statements = concat(
    flatten([for s in local.admin_subjects : [
      "Allow ${s} to manage cluster-family in compartment id ${local.compartment}",
      "Allow ${s} to read keys in compartment id ${local.compartment} where target.key.id = '${var.kms_key_id}'",
    ]]),
    [for s in local.deployer_subjects : "Allow ${s} to use clusters in compartment id ${local.compartment}"],
  )

  lifecycle {
    precondition {
      condition     = alltrue([for i in concat(var.admin_identities, var.deployer_identities) : can(regex(local.identity_pattern, i))])
      error_message = "On Oracle Cloud, admin_identities and deployer_identities list group or dynamic group OCIDs (ocid1.group... or ocid1.dynamicgroup...): OCI policies name groups, never users."
    }
  }
}

resource "oci_core_network_security_group" "this" {
  for_each       = toset(["api", "nodes", "pods"])
  compartment_id = local.compartment
  vcn_id         = data.oci_core_subnet.private[0].vcn_id
  display_name   = "${local.cluster_name}-${each.key}"
  freeform_tags  = local.freeform
}

locals {
  # Oracle's security rules for VCN-native pod networking, as flows between
  # the three groups, Oracle's services ("osn") and, for path MTU discovery
  # (ICMP type 3 code 4) only, anywhere. A flow is an egress rule on its
  # source's group and an ingress rule on its destination's. Oracle's optional
  # rules (SSH to the nodes, the nodes' and pods' internet egress, the API from
  # outside the network) are left out.
  flows = {
    nodes-api-6443  = { from = "nodes", to = "api", protocol = "tcp", port = 6443, why = "Kubelets to the API server" }
    nodes-api-12250 = { from = "nodes", to = "api", protocol = "tcp", port = 12250, why = "Nodes to the control plane" }
    pods-api-6443   = { from = "pods", to = "api", protocol = "tcp", port = 6443, why = "Pods to the API server" }
    pods-api-12250  = { from = "pods", to = "api", protocol = "tcp", port = 12250, why = "Pods to the control plane" }
    api-nodes-10250 = { from = "api", to = "nodes", protocol = "tcp", port = 10250, why = "API server to the kubelets" }
    api-pods        = { from = "api", to = "pods", protocol = "all", port = null, why = "API server to pods (webhooks, metrics)" }
    nodes-pods      = { from = "nodes", to = "pods", protocol = "all", port = null, why = "Nodes to pods" }
    pods-pods       = { from = "pods", to = "pods", protocol = "all", port = null, why = "Pods to pods" }
    api-osn         = { from = "api", to = "osn", protocol = "tcp", port = null, why = "API endpoint to OKE" }
    nodes-osn       = { from = "nodes", to = "osn", protocol = "tcp", port = null, why = "Nodes to Oracle's services" }
    pods-osn        = { from = "pods", to = "osn", protocol = "tcp", port = null, why = "Pods to Oracle's services" }
    nodes-api-mtu   = { from = "nodes", to = "api", protocol = "mtu", port = null, why = "Path MTU discovery" }
    api-nodes-mtu   = { from = "api", to = "nodes", protocol = "mtu", port = null, why = "Path MTU discovery" }
    api-osn-mtu     = { from = "api", to = "osn", protocol = "mtu", port = null, why = "Path MTU discovery" }
    any-nodes-mtu   = { from = "any", to = "nodes", protocol = "mtu", port = null, why = "Path MTU discovery" }
    nodes-any-mtu   = { from = "nodes", to = "any", protocol = "mtu", port = null, why = "Path MTU discovery" }
    pods-any-mtu    = { from = "pods", to = "any", protocol = "mtu", port = null, why = "Path MTU discovery" }
  }
  nsgs = ["api", "nodes", "pods"]
  rules = merge(
    { for k, f in local.flows : "${k}-out" => merge(f, { group = f.from, direction = "EGRESS", peer = f.to }) if contains(local.nsgs, f.from) },
    { for k, f in local.flows : "${k}-in" => merge(f, { group = f.to, direction = "INGRESS", peer = f.from }) if contains(local.nsgs, f.to) },
  )
  peer_type = { osn = "SERVICE_CIDR_BLOCK", any = "CIDR_BLOCK" }
  peer      = { osn = data.oci_core_services.all.services[0].cidr_block, any = "0.0.0.0/0" }
}

resource "oci_core_network_security_group_security_rule" "cluster" {
  for_each                  = local.rules
  network_security_group_id = oci_core_network_security_group.this[each.value.group].id
  direction                 = each.value.direction
  protocol                  = { tcp = "6", all = "all", mtu = "1" }[each.value.protocol]
  description               = each.value.why
  source_type               = each.value.direction == "INGRESS" ? lookup(local.peer_type, each.value.peer, "NETWORK_SECURITY_GROUP") : null
  source                    = each.value.direction == "INGRESS" ? (contains(local.nsgs, each.value.peer) ? oci_core_network_security_group.this[each.value.peer].id : local.peer[each.value.peer]) : null
  destination_type          = each.value.direction == "EGRESS" ? lookup(local.peer_type, each.value.peer, "NETWORK_SECURITY_GROUP") : null
  destination               = each.value.direction == "EGRESS" ? (contains(local.nsgs, each.value.peer) ? oci_core_network_security_group.this[each.value.peer].id : local.peer[each.value.peer]) : null

  dynamic "tcp_options" {
    for_each = each.value.protocol == "tcp" && each.value.port != null ? [each.value.port] : []
    content {
      destination_port_range {
        min = tcp_options.value
        max = tcp_options.value
      }
    }
  }

  dynamic "icmp_options" {
    for_each = each.value.protocol == "mtu" ? [1] : []
    content {
      type = 3
      code = 4
    }
  }
}

resource "oci_containerengine_cluster" "this" {
  compartment_id     = local.compartment
  name               = local.cluster_name
  kubernetes_version = local.version
  vcn_id             = data.oci_core_subnet.private[0].vcn_id
  type               = "ENHANCED_CLUSTER"
  kms_key_id         = var.kms_key_id
  freeform_tags      = local.freeform

  cluster_pod_network_options {
    cni_type = "OCI_VCN_IP_NATIVE"
  }

  endpoint_config {
    subnet_id            = var.subnet_ids[0]
    is_public_ip_enabled = false
    nsg_ids              = [oci_core_network_security_group.this["api"].id]
  }

  options {
    kubernetes_network_config {
      services_cidr = local.service_cidr
    }
    # Volumes and load balancers that Kubernetes creates carry the tags too.
    persistent_volume_config {
      freeform_tags = local.freeform
    }
    service_lb_config {
      freeform_tags = local.freeform
    }
  }

  depends_on = [oci_identity_policy.keys]

  lifecycle {
    precondition {
      condition     = length(var.api_allowed_cidrs) == 0
      error_message = "On Oracle Cloud the Kubernetes API has no public endpoint (it would need a public subnet, and moving it means a new cluster): leave api_allowed_cidrs empty and reach the API through an OCI Bastion port-forwarding session."
    }
    precondition {
      condition     = can(regex(local.key_pattern, var.kms_key_id))
      error_message = "On Oracle Cloud, kms_key_id is the data key's OCID (ocid1.key..., the kms module's key_ids[\"data\"])."
    }
    precondition {
      condition     = local.version != ""
      error_message = "OKE offers no ${var.kubernetes_version}.x version in this region yet; pick a kubernetes_version that it lists."
    }
    precondition {
      condition     = length(distinct([for s in data.oci_core_subnet.private : s.vcn_id])) == 1
      error_message = "subnet_ids must all be subnets of the environment's network (one VCN)."
    }
    precondition {
      condition     = !anytrue(local.overlaps)
      error_message = "The network's range overlaps the services' range (10.96.0.0/16) on Oracle Cloud; pick another cidr for the network module."
    }
  }
}

resource "oci_containerengine_node_pool" "system" {
  cluster_id         = oci_containerengine_cluster.this.id
  compartment_id     = local.compartment
  name               = "system"
  kubernetes_version = local.version
  node_shape         = "VM.Standard.E5.Flex"
  # Instance metadata only through its v2 endpoints, which need a header that
  # a forwarded request does not carry.
  node_metadata = {
    areLegacyImdsEndpointsDisabled = "true"
  }
  freeform_tags = local.freeform

  node_shape_config {
    ocpus         = 2
    memory_in_gbs = 16
  }

  node_source_details {
    source_type             = "IMAGE"
    image_id                = local.image
    boot_volume_size_in_gbs = 64
  }

  node_config_details {
    size                                = var.env == "production" ? 2 : 1
    kms_key_id                          = var.kms_key_id
    is_pv_encryption_in_transit_enabled = true
    nsg_ids                             = [oci_core_network_security_group.this["nodes"].id]
    freeform_tags                       = local.freeform

    # OCI subnets are regional: a node may start in any availability domain
    # of the region, and OKE spreads nodes across them and their fault domains.
    dynamic "placement_configs" {
      for_each = data.oci_identity_availability_domains.all.availability_domains
      content {
        availability_domain = placement_configs.value.name
        subnet_id           = var.subnet_ids[placement_configs.key % length(var.subnet_ids)]
      }
    }

    node_pool_pod_network_option_details {
      cni_type          = "OCI_VCN_IP_NATIVE"
      pod_subnet_ids    = [var.subnet_ids[0]]
      pod_nsg_ids       = [oci_core_network_security_group.this["pods"].id]
      max_pods_per_node = 31
    }
  }

  initial_node_labels {
    key   = "nexgile.com/host-pool"
    value = "system"
  }

  # Upgrades and new images replace one node at a time, a new one first.
  node_pool_cycling_details {
    is_node_cycling_enabled = true
    maximum_surge           = "1"
    maximum_unavailable     = "0"
  }

  depends_on = [oci_identity_policy.keys, oci_core_network_security_group_security_rule.cluster]

  lifecycle {
    precondition {
      condition     = local.image != ""
      error_message = "OKE lists no Oracle Linux image for Kubernetes ${local.version} in this region."
    }
  }
}

data "oci_containerengine_cluster_kube_config" "this" {
  cluster_id = oci_containerengine_cluster.this.id
  endpoint   = "PRIVATE_ENDPOINT"
}

locals {
  outputs = {
    cluster_id     = oci_containerengine_cluster.this.name
    api_endpoint   = "https://${oci_containerengine_cluster.this.endpoints[0].private_endpoint}"
    ca_certificate = yamldecode(data.oci_containerengine_cluster_kube_config.this.content).clusters[0].cluster["certificate-authority-data"]
  }
}
