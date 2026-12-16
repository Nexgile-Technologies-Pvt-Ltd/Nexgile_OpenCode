# Oracle Cloud implementation of the api-service module (OPS-02 M2, D2): the
# service on the environment's OKE cluster (cluster/oci), on a node pool of its
# own (its own network security group and taint), so it never shares a host
# with a runner or with another service. It runs as its own OKE Workload
# Identity (its namespace and service account in that cluster), which may read
# its own secrets and nothing else, and it reads them as files through the
# Secrets Store CSI driver and Oracle's provider, never through a Kubernetes
# Secret. A public service sits behind a private load balancer that only the
# CDN's load balancer reaches (cdn-static-site/oci admits itself to the load
# balancer's group); OPS-13's edge limits are on the CDN's web application
# firewall, which alone sees the client's address.
#
# What the cluster must run besides, as cluster/aws installs its add-ons
# (cluster/oci does not yet, #416): the Secrets Store CSI driver with Oracle's
# provider (Helm, workload identity on), OKE's metrics server add-on for the
# autoscaler, OKE's Native Ingress Controller add-on with cert-manager, which
# keeps the load balancer's backends to the service's ready pods as Auto
# Mode's TargetGroupBinding does on AWS, and Calico, without which OKE does
# not enforce NetworkPolicy. Without a controller its custom resource fails
# the plan (kubernetes_manifest reads the resource's definition at plan).
#
# Pod traffic is held by network security groups, which OCI applies to each
# pod's own VNIC (VCN-native pod networking): a node pool gives all its pods
# one set of groups, and this pool runs only the service's pods and the
# cluster's DaemonSets. The NetworkPolicy below is AWS's, for when Calico
# enforces it.

data "oci_containerengine_clusters" "this" {
  compartment_id = local.compartment
  name           = var.cluster_id
  state          = ["ACTIVE"]

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
  }
}

locals {
  # Empty without var.oci, so the cluster lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  tenancy     = try(var.oci.tenancy_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }

  namespace = "nexgile-${var.name}"
  pool_name = "nexgile-${var.name}"
  # RUN-09's pod-security.yaml and runner-hosts select platform-api's pods by
  # this label.
  labels          = { "app.kubernetes.io/name" = "nexgile-${var.name}", "app.kubernetes.io/part-of" = "nexgile-cloud" }
  selector        = { "app.kubernetes.io/name" = "nexgile-${var.name}" }
  host_pool_label = { key = "nexgile.com/host-pool", value = var.name }

  # cluster/oci's cluster_id is the cluster's name, nexgile-<env>; its network
  # security groups are nexgile-<env>-api, -nodes and -pods.
  clusters     = data.oci_containerengine_clusters.this.clusters
  cluster      = length(local.clusters) == 1 ? local.clusters[0] : null
  cluster_ocid = try(local.cluster.id, "")
  vcn_id       = try(local.cluster.vcn_id, "")
  version      = try(local.cluster.kubernetes_version, "")
  # The data key, which encrypts the cluster's Secrets and its nodes' boot
  # volumes (cluster/oci's cluster-keys policy lets any node pool of the
  # compartment use it).
  data_key     = try(local.cluster.kms_key_id, "")
  cluster_nsgs = { for k, d in data.oci_core_network_security_groups.cluster : k => length(d.network_security_groups) == 1 ? d.network_security_groups[0].id : "" }

  subnet_pattern = "^ocid1\\.subnet\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  nsg_pattern    = "^ocid1\\.networksecuritygroup\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  secret_pattern = "^ocid1\\.vaultsecret\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  group_pattern  = "^ocid1\\.group\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  cert_pattern   = "^ocid1\\.certificate\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  # Container Registry, which the nodes reach through the service gateway; they
  # have no other way out.
  image_pattern = "^([a-z0-9-]+\\.ocir\\.io|ocir\\.[a-z0-9-]+\\.oci\\.oraclecloud\\.com)/"

  private_cidrs  = [for i in range(length(var.subnet_ids)) : data.oci_core_subnet.private[tostring(i)].cidr_block]
  internal_cidrs = [for i in range(length(var.internal_allowed_subnet_ids)) : data.oci_core_subnet.internal_allowed[tostring(i)].cidr_block]
  osn            = data.oci_core_services.all.services[0].cidr_block

  # Every mount, by name: secret_refs and the internal listener's certificate
  # and key (the contract's secret_mounts). Oracle's provider mounts files only.
  file_secrets = { for k, m in local.secret_mounts : k => m.ref if m.as == "file" }
  # The provider names secrets by vault and name; a SecretProviderClass reads
  # one vault (the environment's, secrets/oci).
  vaults = distinct([for k, d in data.oci_vault_secret.refs : d.vault_id])

  # OKE Workload Identity: the service's own pods in this cluster, and no other
  # principal (a workload cannot be a member of a group or a dynamic group).
  workload = "request.principal.type = 'workload', request.principal.namespace = '${local.namespace}', request.principal.service_account = '${var.name}', request.principal.cluster_id = '${local.cluster_ocid}'"

  # One instance per node, and one node more for a rollout's new pod (max
  # surge 1, max unavailable 0). OKE scales a node pool only through its
  # Cluster Autoscaler add-on, which cluster/oci does not install, so the pool
  # holds max_instances + 1 nodes from the start. An E5 OCPU is two vCPUs:
  # each node has the pod's CPU and one vCPU more, and the pod's memory and
  # 4 GB more, for the kubelet, the cluster's DaemonSets and the CSI driver
  # (at most 64 GB per OCPU).
  node_memory_gb = ceil(var.memory_mb / 1024) + 4
  node_ocpus     = max(1, ceil((var.cpu + 1) / 2), ceil(local.node_memory_gb / 64))
  node_count     = var.max_instances + 1

  # The service's nodes run Oracle's newest Oracle Linux image for the
  # cluster's version, as cluster/oci's system nodes do.
  node_image_pattern = "^Oracle-Linux-[0-9.]+-([0-9]{4}\\.[0-9]{2}\\.[0-9]{2}-[0-9]+)-OKE-${replace(trimprefix(local.version, "v"), ".", "\\.")}-[0-9]+$"
  images = {
    for s in data.oci_containerengine_node_pool_option.this.sources :
    "${regex(local.node_image_pattern, s.source_name)[0]} ${s.source_name}" => s.image_id
    if s.source_type == "IMAGE" && can(regex(local.node_image_pattern, s.source_name))
  }
  image = length(local.images) > 0 ? local.images[reverse(sort(keys(local.images)))[0]] : ""

  # OKE node pools take no taints: the kubelet registers the node with one,
  # through OKE's own start script (Oracle's custom cloud-init).
  cloud_init = <<-EOT
    #!/bin/bash
    curl --fail -H "Authorization: Bearer Oracle" -L0 http://169.254.169.254/opc/v2/instance/metadata/oke_init_script | base64 --decode >/var/run/oke-init.sh
    bash /var/run/oke-init.sh --kubelet-extra-args "--register-with-taints=${local.host_pool_label.key}=${local.host_pool_label.value}:NoSchedule"
  EOT

  # Load balancer: a flexible shape from 10 to 100 Mbps.
  lb_name          = "nexgile-${var.env}-${var.name}"
  lb_min_bandwidth = 10
  lb_max_bandwidth = 100

  # PostgreSQL in the private subnets (postgres/oci admits only allowed_from).
  database_port = 5432
  # Email Delivery's SMTP endpoint, with STARTTLS.
  smtp_port = 587
}

data "oci_core_network_security_groups" "cluster" {
  for_each       = toset(["api", "nodes", "pods"])
  compartment_id = local.compartment
  vcn_id         = local.vcn_id
  display_name   = "${var.cluster_id}-${each.key}"
}

# By position: on an environment's first apply the subnets do not exist yet.
data "oci_core_subnet" "private" {
  for_each  = { for i, id in var.subnet_ids : tostring(i) => id }
  subnet_id = each.value

  lifecycle {
    precondition {
      condition     = can(regex(local.subnet_pattern, each.value))
      error_message = "On Oracle Cloud, subnet_ids lists subnet OCIDs (the network module's private_subnet_ids)."
    }
  }
}

data "oci_core_subnet" "internal_allowed" {
  for_each  = { for i, id in var.internal_allowed_subnet_ids : tostring(i) => id }
  subnet_id = each.value

  lifecycle {
    precondition {
      condition     = can(regex(local.subnet_pattern, each.value))
      error_message = "On Oracle Cloud, internal_allowed_subnet_ids lists subnet OCIDs (the network module's runner_subnet_ids, the collector's subnets)."
    }
  }
}

data "oci_core_services" "all" {
  filter {
    name   = "name"
    values = ["All .* Services In Oracle Services Network"]
    regex  = true
  }
}

data "oci_identity_availability_domains" "all" {
  compartment_id = local.tenancy
}

data "oci_containerengine_node_pool_option" "this" {
  node_pool_option_id   = "all"
  compartment_id        = local.compartment
  node_pool_k8s_version = local.version
}

# Each secret's vault and name, which Oracle's provider reads it by.
data "oci_vault_secret" "refs" {
  for_each  = local.file_secrets
  secret_id = each.value

  lifecycle {
    precondition {
      condition     = can(regex(local.secret_pattern, each.value))
      error_message = "On Oracle Cloud, secret_refs and internal_tls are Vault secret OCIDs (ocid1.vaultsecret..., the secrets module's secret_refs)."
    }
  }
}

# ── Identity: OKE Workload Identity ─────────────────────────────────────────

# Its own secrets, each by its OCID, and nothing else. A workload is named by
# conditions, never by a group, so the reads go to the workload itself even
# when identity is given (object-storage's group, whose user's Customer Secret
# Key the s3 driver reads from two of these secrets). Vault decrypts a secret
# bundle with its key itself; the reader needs no right on the key.
resource "oci_identity_policy" "secrets" {
  count          = length(local.file_secrets) > 0 ? 1 : 0
  compartment_id = local.compartment
  name           = "nexgile-${var.env}-${var.name}-secrets"
  description    = "nexgile ${var.env}: ${var.name}'s pods read their own secrets (OPS-02 api-service)."
  freeform_tags  = local.freeform
  statements     = [for k in sort(keys(local.file_secrets)) : "Allow any-user to read secret-bundles in compartment id ${local.compartment} where ALL {${local.workload}, target.secret.id = '${local.file_secrets[k]}'}"]

  lifecycle {
    precondition {
      condition     = length(local.file_secrets) <= 50
      error_message = "On Oracle Cloud a policy holds at most 50 statements: the service mounts more than 50 secrets."
    }
  }
}

# ── Network: the service's group, on its nodes and its pods ─────────────────

resource "oci_core_network_security_group" "service" {
  compartment_id = local.compartment
  vcn_id         = data.oci_core_subnet.private["0"].vcn_id
  display_name   = "nexgile-${var.env}-${var.name}"
  freeform_tags  = local.freeform

  lifecycle {
    precondition {
      condition     = length(local.clusters) == 1 && local.data_key != ""
      error_message = "On Oracle Cloud, cluster_id is the name of an active OKE cluster in the environment's compartment, with a data key (the cluster module's cluster_id)."
    }
    precondition {
      condition     = alltrue([for k, id in local.cluster_nsgs : id != ""])
      error_message = "The cluster's network security groups (<cluster_id>-api, -nodes and -pods, the cluster module's) are not in its network."
    }
    precondition {
      condition     = alltrue([for k, s in data.oci_core_subnet.private : s.vcn_id == local.vcn_id])
      error_message = "subnet_ids must be private subnets of the cluster's network."
    }
    precondition {
      condition     = can(regex(local.image_pattern, var.image))
      error_message = "On Oracle Cloud, image is in Container Registry (<region key>.ocir.io/..., the registry module's repository_urls): the nodes reach Oracle's services and nothing else on the internet."
    }
    precondition {
      condition     = var.identity == null || can(regex(local.group_pattern, var.identity.id))
      error_message = "On Oracle Cloud, identity is { id = object-storage's platform_api_identity }: the group whose user's Customer Secret Key the s3 driver uses (ocid1.group...)."
    }
    precondition {
      condition     = var.identity == null || length(setsubtract(toset(["OBJECT_STORAGE_ACCESS_KEY_ID", "OBJECT_STORAGE_SECRET_ACCESS_KEY"]), toset(keys(var.secret_refs)))) == 0
      error_message = "On Oracle Cloud, the service uses identity's rights through its user's Customer Secret Key: set OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY in secret_refs (a person creates the key, docs/cloud/infrastructure.md)."
    }
    precondition {
      condition     = !var.public || (var.origin_host_name != null && var.certificate_id != null)
      error_message = "On Oracle Cloud, a public service needs origin_host_name and certificate_id: its private load balancer serves the CDN with that certificate."
    }
    precondition {
      condition     = var.certificate_id == null || can(regex(local.cert_pattern, var.certificate_id))
      error_message = "On Oracle Cloud, certificate_id is a certificate of OCI's Certificates service for origin_host_name (ocid1.certificate...), in the service's own region."
    }
    precondition {
      condition     = alltrue([for k, m in local.secret_mounts : m.as == "file"])
      error_message = "On Oracle Cloud, secret_refs are mounted as files (as = \"file\"): Oracle's provider for the Secrets Store CSI driver mounts files, and no Kubernetes Secret holds a value."
    }
    precondition {
      condition     = var.public || alltrue([for c in var.allowed_callers : can(regex(local.nsg_pattern, c))])
      error_message = "On Oracle Cloud, allowed_callers are network security group OCIDs (ocid1.networksecuritygroup...): another api-service's service_identity."
    }
  }
}

# The public listener's load balancer: in from the CDN's load balancer only,
# which adds that rule itself (cdn-static-site/oci); out to the service.
resource "oci_core_network_security_group" "load_balancer" {
  count          = var.public ? 1 : 0
  compartment_id = local.compartment
  vcn_id         = data.oci_core_subnet.private["0"].vcn_id
  display_name   = "nexgile-${var.env}-${var.name}-lb"
  freeform_tags  = local.freeform
}

locals {
  service_nsg = oci_core_network_security_group.service.id
  lb_nsg      = var.public ? oci_core_network_security_group.load_balancer[0].id : ""

  # Each rule: the group it is on, its direction, protocol and port, and the
  # peer. A flow between two groups is an egress rule on its source's and an
  # ingress rule on its destination's. Keyed by name and position, so the plan
  # knows them when the groups and subnets exist only after apply.
  rules = merge(
    {
      # The pool's nodes and pods to each other: the kubelet's probes, and the
      # collector on the node the pod shares (AWS's within-pool rules).
      within-in  = { nsg = local.service_nsg, direction = "INGRESS", protocol = "all", port = null, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "${var.name} nodes and pods to each other" }
      within-out = { nsg = local.service_nsg, direction = "EGRESS", protocol = "all", port = null, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "${var.name} nodes and pods to each other" }

      # The Kubernetes API (OPS-11's runner provider; 12250 is where OKE
      # exchanges a pod's token for its workload identity) and the cluster's
      # DNS, which runs on the system pool's pods.
      api-6443-out  = { nsg = local.service_nsg, direction = "EGRESS", protocol = "tcp", port = 6443, peer_type = "NETWORK_SECURITY_GROUP", peer = local.cluster_nsgs["api"], why = "${var.name} pods to the Kubernetes API" }
      api-6443-in   = { nsg = local.cluster_nsgs["api"], direction = "INGRESS", protocol = "tcp", port = 6443, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "nexgile ${var.env} ${var.name} pods to the Kubernetes API" }
      api-12250-out = { nsg = local.service_nsg, direction = "EGRESS", protocol = "tcp", port = 12250, peer_type = "NETWORK_SECURITY_GROUP", peer = local.cluster_nsgs["api"], why = "${var.name} pods to the control plane (workload identity)" }
      api-12250-in  = { nsg = local.cluster_nsgs["api"], direction = "INGRESS", protocol = "tcp", port = 12250, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "nexgile ${var.env} ${var.name} pods to the control plane (workload identity)" }
      dns-udp-out   = { nsg = local.service_nsg, direction = "EGRESS", protocol = "udp", port = 53, peer_type = "NETWORK_SECURITY_GROUP", peer = local.cluster_nsgs["pods"], why = "${var.name} pods to the cluster's DNS" }
      dns-udp-in    = { nsg = local.cluster_nsgs["pods"], direction = "INGRESS", protocol = "udp", port = 53, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "nexgile ${var.env} ${var.name} pods to the cluster's DNS" }
      dns-tcp-out   = { nsg = local.service_nsg, direction = "EGRESS", protocol = "tcp", port = 53, peer_type = "NETWORK_SECURITY_GROUP", peer = local.cluster_nsgs["pods"], why = "${var.name} pods to the cluster's DNS" }
      dns-tcp-in    = { nsg = local.cluster_nsgs["pods"], direction = "INGRESS", protocol = "tcp", port = 53, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "nexgile ${var.env} ${var.name} pods to the cluster's DNS" }

      # Oracle's services through the service gateway, on HTTPS only: Vault
      # (the CSI driver's provider) and Object Storage (the s3 driver). The
      # nodes pull images through the cluster's own node group.
      osn-out = { nsg = local.service_nsg, direction = "EGRESS", protocol = "tcp", port = 443, peer_type = "SERVICE_CIDR_BLOCK", peer = local.osn, why = "${var.name} to Oracle's services through the service gateway" }

      # Path MTU discovery (ICMP type 3 code 4), as cluster/oci allows it.
      mtu-in  = { nsg = local.service_nsg, direction = "INGRESS", protocol = "mtu", port = null, peer_type = "CIDR_BLOCK", peer = "0.0.0.0/0", why = "Path MTU discovery" }
      mtu-out = { nsg = local.service_nsg, direction = "EGRESS", protocol = "mtu", port = null, peer_type = "CIDR_BLOCK", peer = "0.0.0.0/0", why = "Path MTU discovery" }
    },

    # The public listener, from the load balancer only.
    var.public ? {
      lb-out = { nsg = local.lb_nsg, direction = "EGRESS", protocol = "tcp", port = var.port, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "The load balancer to ${var.name}'s listener" }
      lb-in  = { nsg = local.service_nsg, direction = "INGRESS", protocol = "tcp", port = var.port, peer_type = "NETWORK_SECURITY_GROUP", peer = local.lb_nsg, why = "The load balancer to ${var.name}'s listener" }
    } : {},

    # A service that is not public: its callers' groups only, and the callers
    # may reach it.
    merge([for i, c in(var.public ? [] : var.allowed_callers) : {
      "caller-${i}-in"  = { nsg = local.service_nsg, direction = "INGRESS", protocol = "tcp", port = var.port, peer_type = "NETWORK_SECURITY_GROUP", peer = c, why = "An allowed caller to ${var.name}'s listener" }
      "caller-${i}-out" = { nsg = c, direction = "EGRESS", protocol = "tcp", port = var.port, peer_type = "NETWORK_SECURITY_GROUP", peer = local.service_nsg, why = "To nexgile ${var.env} ${var.name}'s listener" }
    }]...),

    # The internal listener (PLT-15's runner API, /metrics), from the runner
    # and collector subnets only; never from the load balancer.
    { for i, s in var.internal_allowed_subnet_ids : "internal-${i}-in" => {
      nsg = local.service_nsg, direction = "INGRESS", protocol = "tcp", port = var.internal_port, peer_type = "CIDR_BLOCK", peer = local.internal_cidrs[i], why = "internal_allowed_subnet_ids to ${var.name}'s internal listener"
    } },

    var.database_access ? { for i, s in var.subnet_ids : "postgres-${i}-out" => {
      nsg = local.service_nsg, direction = "EGRESS", protocol = "tcp", port = local.database_port, peer_type = "CIDR_BLOCK", peer = local.private_cidrs[i], why = "${var.name} to PostgreSQL in the private subnets"
    } } : {},

    # With internet_egress, out through the NAT's fixed address: HTTPS (GitHub,
    # the sign-in server, billing, the runner provider) and SMTP. Without it,
    # nothing reaches the internet: unlike AWS's hosts, these nodes need none
    # for images or the cloud's own endpoints.
    var.internet_egress ? { for p in [443, local.smtp_port] : "internet-${p}-out" => {
      nsg = local.service_nsg, direction = "EGRESS", protocol = "tcp", port = p, peer_type = "CIDR_BLOCK", peer = "0.0.0.0/0", why = "${var.name} to the internet through the NAT on ${p}"
    } } : {},
  )
}

resource "oci_core_network_security_group_security_rule" "this" {
  for_each                  = local.rules
  network_security_group_id = each.value.nsg
  direction                 = each.value.direction
  protocol                  = { tcp = "6", udp = "17", all = "all", mtu = "1" }[each.value.protocol]
  description               = each.value.why
  stateless                 = false
  source_type               = each.value.direction == "INGRESS" ? each.value.peer_type : null
  source                    = each.value.direction == "INGRESS" ? each.value.peer : null
  destination_type          = each.value.direction == "EGRESS" ? each.value.peer_type : null
  destination               = each.value.direction == "EGRESS" ? each.value.peer : null

  dynamic "tcp_options" {
    for_each = each.value.protocol == "tcp" ? [each.value.port] : []
    content {
      destination_port_range {
        min = tcp_options.value
        max = tcp_options.value
      }
    }
  }

  dynamic "udp_options" {
    for_each = each.value.protocol == "udp" ? [each.value.port] : []
    content {
      destination_port_range {
        min = udp_options.value
        max = udp_options.value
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

# ── The node pool ───────────────────────────────────────────────────────────

resource "oci_containerengine_node_pool" "this" {
  cluster_id         = local.cluster_ocid
  compartment_id     = local.compartment
  name               = local.pool_name
  kubernetes_version = local.version
  node_shape         = "VM.Standard.E5.Flex"
  # Instance metadata only through its v2 endpoints, which need a header that
  # a forwarded request does not carry; the start script registers the taint.
  node_metadata = {
    areLegacyImdsEndpointsDisabled = "true"
    user_data                      = base64encode(local.cloud_init)
  }
  freeform_tags = local.freeform

  node_shape_config {
    ocpus         = local.node_ocpus
    memory_in_gbs = local.node_memory_gb
  }

  node_source_details {
    source_type             = "IMAGE"
    image_id                = local.image
    boot_volume_size_in_gbs = 64
  }

  node_config_details {
    size                                = local.node_count
    kms_key_id                          = local.data_key
    is_pv_encryption_in_transit_enabled = true
    # The cluster's node group (the kubelet to the API, the API to the kubelet,
    # image pulls through the service gateway) and the service's own.
    nsg_ids       = [local.cluster_nsgs["nodes"], local.service_nsg]
    freeform_tags = local.freeform

    # OCI subnets are regional: a node may start in any availability domain
    # of the region, and OKE spreads nodes across them and their fault domains.
    dynamic "placement_configs" {
      for_each = data.oci_identity_availability_domains.all.availability_domains
      content {
        availability_domain = placement_configs.value.name
        subnet_id           = var.subnet_ids[placement_configs.key % length(var.subnet_ids)]
      }
    }

    # The service's pods take addresses in the first private subnet, as the
    # system pool's do, in the service's group alone: not the cluster's pod
    # group, which every other pool's pods share.
    node_pool_pod_network_option_details {
      cni_type          = "OCI_VCN_IP_NATIVE"
      pod_subnet_ids    = [var.subnet_ids[0]]
      pod_nsg_ids       = [local.service_nsg]
      max_pods_per_node = 31
    }
  }

  initial_node_labels {
    key   = local.host_pool_label.key
    value = local.host_pool_label.value
  }

  # Upgrades and new images replace one node at a time, a new one first.
  node_pool_cycling_details {
    is_node_cycling_enabled = true
    maximum_surge           = "1"
    maximum_unavailable     = "0"
  }

  depends_on = [oci_core_network_security_group_security_rule.this]

  lifecycle {
    precondition {
      condition     = local.image != ""
      error_message = "OKE lists no Oracle Linux image for the cluster's Kubernetes version (${local.version}) in this region."
    }
  }
}

# ── The service ─────────────────────────────────────────────────────────────

resource "kubernetes_namespace_v1" "this" {
  metadata {
    name = local.namespace
    labels = merge(
      {
        "pod-security.kubernetes.io/enforce" = "restricted"
        "app.kubernetes.io/part-of"          = "nexgile-cloud"
      },
      # The ingress controller holds a new pod unready until the load balancer
      # finds it healthy, so a rollout never empties the backend set.
      var.public ? { "podreadiness.ingress.oraclecloud.com/pod-readiness-gate-inject" = "enabled" } : {},
    )
  }
}

# Its token is the workload identity's (OKE exchanges it for the pod's OCI
# principal), and lets OPS-11's runner provider call the Kubernetes API once
# runner-hosts grants it a Role in the runners' namespace; it has no other
# right in the cluster.
resource "kubernetes_service_account_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels
  }
  automount_service_account_token = true
}

# Each secret, by its vault and name, as /run/secrets/nexgile/<NAME>; the provider
# reads it as the pod's workload identity.
resource "kubernetes_manifest" "secrets" {
  count = length(local.file_secrets) > 0 ? 1 : 0
  manifest = {
    apiVersion = "secrets-store.csi.x-k8s.io/v1"
    kind       = "SecretProviderClass"
    metadata   = { name = var.name, namespace = kubernetes_namespace_v1.this.metadata[0].name }
    spec = {
      provider = "oci"
      parameters = {
        authType = "workload"
        vaultId  = try(local.vaults[0], "")
        secrets  = yamlencode([for k in sort(keys(local.file_secrets)) : { name = data.oci_vault_secret.refs[k].secret_name, fileName = k }])
      }
    }
  }

  lifecycle {
    precondition {
      condition     = length(local.vaults) == 1
      error_message = "On Oracle Cloud, the service's secrets are all in one vault (the environment's, secrets/oci): a SecretProviderClass reads one."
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

        # Spread over the availability domains (two in production, OPS-02
        # step 3), and over the fault domains of a region that has one.
        topology_spread_constraint {
          max_skew           = 1
          topology_key       = "topology.kubernetes.io/zone"
          when_unsatisfiable = "DoNotSchedule"
          label_selector {
            match_labels = local.selector
          }
        }
        topology_spread_constraint {
          max_skew           = 1
          topology_key       = "oci.oraclecloud.com/fault-domain"
          when_unsatisfiable = "ScheduleAnyway"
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
              driver            = "secrets-store.csi.k8s.io"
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

  depends_on = [oci_containerengine_node_pool.this, kubernetes_manifest.secrets, oci_identity_policy.secrets]
}

# The public listener, and the internal one at <name>.<namespace>.svc.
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

# In: the public listener from the private subnets (the load balancer's
# addresses, the kubelet's probes and the services there), the internal one
# from internal_allowed_subnet_ids and the environment's collector (OPS-04's
# otel-collector, which scrapes /metrics from the node it shares with the pod)
# only. Out is the network security groups'.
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

    ingress {
      dynamic "from" {
        for_each = local.private_cidrs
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

    dynamic "ingress" {
      for_each = length(var.internal_allowed_subnet_ids) > 0 ? [1] : []
      content {
        dynamic "from" {
          for_each = local.internal_cidrs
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

    ingress {
      from {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = "nexgile-observability" }
        }
        pod_selector {
          match_labels = { "app.kubernetes.io/name" = "nexgile-otel-collector" }
        }
      }
      ports {
        protocol = "TCP"
        port     = tostring(var.internal_port)
      }
    }
  }
}

# ── The private load balancer, which only the CDN's load balancer reaches ───

# OpenTofu makes the load balancer, so its id is known to the CDN; OKE's
# Native Ingress Controller adds the HTTPS listener (origin_host_name's
# certificate from OCI's Certificates service, TLS 1.2 and 1.3) and keeps its
# backends to the service's ready pods. The ingress class names this load
# balancer, with the same name, shape, group and tags, so the controller
# changes none of them, and leaves it in place if the class is deleted.
resource "oci_load_balancer_load_balancer" "this" {
  count                        = var.public ? 1 : 0
  compartment_id               = local.compartment
  display_name                 = local.lb_name
  shape                        = "flexible"
  subnet_ids                   = [var.subnet_ids[0]]
  is_private                   = true
  network_security_group_ids   = [local.lb_nsg]
  is_delete_protection_enabled = var.env == "production"
  freeform_tags                = local.freeform

  shape_details {
    minimum_bandwidth_in_mbps = local.lb_min_bandwidth
    maximum_bandwidth_in_mbps = local.lb_max_bandwidth
  }

  # The controller copies the compartment's tag defaults onto it.
  lifecycle {
    ignore_changes = [defined_tags]
  }
}

resource "oci_logging_log_group" "this" {
  count          = var.public ? 1 : 0
  compartment_id = local.compartment
  display_name   = local.lb_name
  description    = "nexgile ${var.env}: ${var.name}'s load balancer logs (OPS-02 api-service)."
  freeform_tags  = local.freeform
}

# Every request and every error of the load balancer, kept 90 days.
resource "oci_logging_log" "load_balancer" {
  for_each           = toset(var.public ? ["access", "error"] : [])
  display_name       = "${local.lb_name}-${each.key}"
  log_group_id       = oci_logging_log_group.this[0].id
  log_type           = "SERVICE"
  is_enabled         = true
  retention_duration = 90
  freeform_tags      = local.freeform

  configuration {
    compartment_id = local.compartment
    source {
      category    = each.key
      resource    = oci_load_balancer_load_balancer.this[0].id
      service     = "loadbalancer"
      source_type = "OCISERVICE"
    }
  }
}

resource "kubernetes_manifest" "ingress_parameters" {
  count = var.public ? 1 : 0
  manifest = {
    apiVersion = "ingress.oraclecloud.com/v1beta1"
    kind       = "IngressClassParameters"
    metadata   = { name = var.name, namespace = kubernetes_namespace_v1.this.metadata[0].name }
    spec = {
      compartmentId    = local.compartment
      subnetId         = var.subnet_ids[0]
      loadBalancerName = local.lb_name
      isPrivate        = true
      minBandwidthMbps = local.lb_min_bandwidth
      maxBandwidthMbps = local.lb_max_bandwidth
    }
  }
}

resource "kubernetes_ingress_class_v1" "this" {
  count = var.public ? 1 : 0
  metadata {
    name = local.namespace
    annotations = {
      "oci-native-ingress.oraclecloud.com/id"                         = oci_load_balancer_load_balancer.this[0].id
      "oci-native-ingress.oraclecloud.com/network-security-group-ids" = local.lb_nsg
      "oci-native-ingress.oraclecloud.com/freeform-tags"              = jsonencode(local.freeform)
      "oci-native-ingress.oraclecloud.com/delete-protection-enabled"  = "true"
    }
  }
  spec {
    controller = "oci.oraclecloud.com/native-ingress-controller"
    parameters {
      api_group = "ingress.oraclecloud.com"
      kind      = "IngressClassParameters"
      name      = kubernetes_manifest.ingress_parameters[0].manifest.metadata.name
      namespace = kubernetes_namespace_v1.this.metadata[0].name
      scope     = "Namespace"
    }
  }

  # The controller records the tag defaults it found.
  lifecycle {
    ignore_changes = [metadata[0].annotations["oci-native-ingress.oraclecloud.com/implicit-default-tags"]]
  }
}

# Every path to the public listener, over HTTPS on 443 with origin_host_name's
# certificate; plain HTTP to the pods, inside the network, as AWS's target
# group. The idle timeout keeps the gateway's WebSockets open.
resource "kubernetes_ingress_v1" "this" {
  count = var.public ? 1 : 0
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels
    annotations = {
      "oci-native-ingress.oraclecloud.com/certificate-ocid"                  = var.certificate_id
      "oci-native-ingress.oraclecloud.com/https-listener-port"               = "443"
      "oci-native-ingress.oraclecloud.com/listener-ssl-config"               = jsonencode({ cipherSuiteName = "oci-tls-12-13-ssl-cipher-suite-v3", protocols = ["TLSv1.2", "TLSv1.3"] })
      "oci-native-ingress.oraclecloud.com/listener-connection-idle-timeout"  = tostring(var.lb_idle_timeout_seconds)
      "oci-native-ingress.oraclecloud.com/protocol"                          = "HTTP"
      "oci-native-ingress.oraclecloud.com/backend-tls-enabled"               = "false"
      "oci-native-ingress.oraclecloud.com/policy"                            = "LEAST_CONNECTIONS"
      "oci-native-ingress.oraclecloud.com/healthcheck-protocol"              = "HTTP"
      "oci-native-ingress.oraclecloud.com/healthcheck-port"                  = tostring(var.port)
      "oci-native-ingress.oraclecloud.com/healthcheck-path"                  = var.readiness_path
      "oci-native-ingress.oraclecloud.com/healthcheck-return-code"           = "200"
      "oci-native-ingress.oraclecloud.com/healthcheck-interval-milliseconds" = "10000"
      "oci-native-ingress.oraclecloud.com/healthcheck-retries"               = "3"
    }
  }
  spec {
    ingress_class_name = kubernetes_ingress_class_v1.this[0].metadata[0].name
    rule {
      http {
        path {
          path      = "/"
          path_type = "Prefix"
          backend {
            service {
              name = kubernetes_service_v1.this.metadata[0].name
              port {
                number = var.port
              }
            }
          }
        }
      }
    }
  }
  wait_for_load_balancer = false
}

locals {
  outputs = {
    public_url       = var.public ? "https://${var.origin_host_name}" : null
    load_balancer    = var.public ? { id = oci_load_balancer_load_balancer.this[0].id } : null
    internal_address = "${var.name}.${local.namespace}.svc.cluster.local:${var.internal_port}"
    service_identity = local.service_nsg
  }
}
