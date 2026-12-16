# AWS implementation of the runner-hosts module (OPS-11 M2, D2): the runners'
# node pool on the environment's EKS Auto Mode cluster. Each runner pod runs
# in AWS's isolated-sandbox runtime class (Nitro Sandboxes: a Firecracker
# microVM per pod, with its own guest kernel), which Auto Mode installs. The
# pool has its own subnets, security group and taint, so no other workload
# shares a host with a runner. Workspace volumes are EBS volumes encrypted
# with the data key, one per pod (ReadWriteOncePod). The NetworkPolicy and the
# security group render the contract's network_rules.

data "aws_eks_cluster" "this" {
  name = var.cluster_id
}

data "aws_subnet" "runner" {
  id = var.subnet_ids[0]
}

locals {
  node_pool_name = "nexgile-runners"
  storage_class  = "nexgile-runner-volumes"
  host           = regex("^([0-9]+)-vcpu-([0-9]+)-gb$", var.host_size)
  host_vcpus     = tonumber(local.host[0])
  host_gib       = tonumber(local.host[1])
  label          = local.runner_settings.host_pool_label

  cluster_security_group_id = one(data.aws_eks_cluster.this.vpc_config).cluster_security_group_id
  node_role_arn             = one(data.aws_eks_cluster.this.compute_config).node_role_arn
  node_role_name            = element(split("/", local.node_role_arn), length(split("/", local.node_role_arn)) - 1)

  # The cluster's DNS. EKS Auto Mode runs CoreDNS on every node and makes no
  # kube-dns Service or pod in kube-system, so a NetworkPolicy has nothing to
  # select: pods ask the tenth address of the cluster's service range, which
  # "stays fixed for the lifetime of the cluster" (AWS, "Use network policies
  # with EKS Auto Mode"). IPv4, as the rest of this folder's rules.
  cluster_dns_cidr = "${cidrhost(one(data.aws_eks_cluster.this.kubernetes_network_config).service_ipv4_cidr, 10)}/32"

  # The runtime classes Auto Mode installs (Nitro Sandboxes, Kubernetes 1.36+).
  sandbox_runtime_classes = ["isolated-sandbox", "confidential-sandbox"]
  # Instance families Auto Mode does not offer for Nitro Sandboxes at launch.
  unsandboxed_families = ["r5a", "r5ad", "m5ad"]

  # Where platform-api's pods run (the api-service instance's namespace and
  # the label of RUN-09's pod-security.yaml).
  platform_namespace = "nexgile-platform-api"
  platform_labels    = { "app.kubernetes.io/name" = "nexgile-platform-api" }
  runner_labels      = { "app.kubernetes.io/name" = "nexgile-runner" }
  gateway_labels     = { "app.kubernetes.io/name" = "nexgile-egress-gateway" }
}

# ── Network: the hosts' security group ──────────────────────────────────────

resource "aws_security_group" "runners" {
  name        = "nexgile-${var.env}-runners"
  description = "nexgile ${var.env}: runner hosts (OPS-11); in from platform-api only"
  vpc_id      = data.aws_subnet.runner.vpc_id
  tags        = merge(local.tags, { Name = "nexgile-${var.env}-runners" })

  lifecycle {
    precondition {
      condition     = var.runtime.isolation == "microvm" && contains(local.sandbox_runtime_classes, var.runtime.runtime_class) && !var.runtime.user_namespaces
      error_message = "On AWS, runners run in a Nitro Sandbox: runtime = { isolation = \"microvm\", runtime_class = \"isolated-sandbox\", user_namespaces = false }. Its runtime does not start a pod with hostUsers: false; each pod has its own guest kernel instead (#437)."
    }
    precondition {
      condition     = !var.runtime.guest_user_namespaces || var.runtime.runtime_class == "isolated-sandbox"
      error_message = "On AWS, runtime.guest_user_namespaces goes with runtime_class = \"isolated-sandbox\" alone: the class the privileged init container was tried in, where AWS documents that a privileged container's privileges hold inside the Nitro Sandbox only (#437)."
    }
    precondition {
      condition     = alltrue([for i in var.ingress_identities : startswith(i, "sg-")])
      error_message = "On AWS, ingress_identities lists security group ids (sg-...): api-service's service_identity."
    }
  }
}

# Only platform-api reaches a runner, on its RPC and health ports. Keyed by
# position and port: on an environment's first apply platform-api's group
# does not exist yet, and the plan must still know how many rules there are.
locals {
  platform_ports = {
    for p in setproduct(range(length(var.ingress_identities)), [var.rpc_port, var.health_port]) :
    "${p[0]}:${p[1]}" => { group = var.ingress_identities[p[0]], port = p[1] }
  }
}

resource "aws_vpc_security_group_ingress_rule" "from_platform" {
  for_each                     = local.platform_ports
  security_group_id            = aws_security_group.runners.id
  description                  = "platform-api to a runner ${each.value.port == var.rpc_port ? "RPC" : "health"} port"
  referenced_security_group_id = each.value.group
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
  tags                         = local.tags
}

# And platform-api's group may reach them (its own rules allow out only what
# it needs).
resource "aws_vpc_security_group_egress_rule" "platform_to_runners" {
  for_each                     = local.platform_ports
  security_group_id            = each.value.group
  description                  = "To the nexgile ${var.env} runner ${each.value.port == var.rpc_port ? "RPC" : "health"} port"
  referenced_security_group_id = aws_security_group.runners.id
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
  tags                         = local.tags
}

# The control plane reaches each host's kubelet.
resource "aws_vpc_security_group_ingress_rule" "from_control_plane" {
  security_group_id            = aws_security_group.runners.id
  description                  = "EKS control plane to the kubelet"
  referenced_security_group_id = local.cluster_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 10250
  to_port                      = 10250
  tags                         = local.tags
}

# Between the pool's own hosts (a runner and its workspace's egress gateway);
# the NetworkPolicy below keeps runners apart.
resource "aws_vpc_security_group_ingress_rule" "within_pool" {
  security_group_id            = aws_security_group.runners.id
  description                  = "Runner hosts to each other (runner to egress gateway)"
  referenced_security_group_id = aws_security_group.runners.id
  ip_protocol                  = "-1"
  tags                         = local.tags
}

resource "aws_vpc_security_group_egress_rule" "within_pool" {
  security_group_id            = aws_security_group.runners.id
  description                  = "Runner hosts to each other (runner to egress gateway)"
  referenced_security_group_id = aws_security_group.runners.id
  ip_protocol                  = "-1"
  tags                         = local.tags
}

# The Kubernetes API, the cluster's DNS on the system nodes, and nothing else
# of the cluster's.
resource "aws_vpc_security_group_egress_rule" "to_cluster" {
  for_each                     = { api = ["tcp", 443], dns_udp = ["udp", 53], dns_tcp = ["tcp", 53] }
  security_group_id            = aws_security_group.runners.id
  description                  = "Runner hosts to the cluster (${each.key})"
  referenced_security_group_id = local.cluster_security_group_id
  ip_protocol                  = each.value[0]
  from_port                    = each.value[1]
  to_port                      = each.value[1]
  tags                         = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "cluster_from_runners" {
  for_each                     = { api = ["tcp", 443], dns_udp = ["udp", 53], dns_tcp = ["tcp", 53] }
  security_group_id            = local.cluster_security_group_id
  description                  = "nexgile ${var.env} runner hosts to the cluster (${each.key})"
  referenced_security_group_id = aws_security_group.runners.id
  ip_protocol                  = each.value[0]
  from_port                    = each.value[1]
  to_port                      = each.value[1]
  tags                         = local.tags
}

# platform-api's internal listener (PLT-15), the one platform-api port a
# runner reaches.
resource "aws_vpc_security_group_egress_rule" "to_platform_internal" {
  for_each                     = { for i, g in var.ingress_identities : tostring(i) => g }
  security_group_id            = aws_security_group.runners.id
  description                  = "Runner hosts to the platform-api internal listener"
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = var.platform_internal.port
  to_port                      = var.platform_internal.port
  tags                         = local.tags
}

# Out through the NAT's fixed addresses on 80 and 443 only: image pulls and
# AWS's endpoints from the hosts, and the egress gateway's allow-listed hosts
# (RUN-09). Runner pods themselves reach only the gateway (NetworkPolicy).
# Reason: the hosts pull images and reach AWS's endpoints, and the egress gateway
# reaches RUN-09's allow-list, through the NAT. Owner: dev170. Exception row: 1.
#trivy:ignore:AWS-0104:exp:2027-03-09
resource "aws_vpc_security_group_egress_rule" "internet" {
  for_each          = toset(["80", "443"])
  security_group_id = aws_security_group.runners.id
  description       = "Runner hosts to the internet through the NAT on ${each.key}"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = tonumber(each.key)
  to_port           = tonumber(each.key)
  tags              = local.tags
}

# ── The node pool ───────────────────────────────────────────────────────────

resource "kubernetes_manifest" "node_class" {
  manifest = {
    apiVersion = "eks.amazonaws.com/v1"
    kind       = "NodeClass"
    metadata   = { name = local.node_pool_name }
    spec = {
      role                       = local.node_role_name
      subnetSelectorTerms        = [for id in var.subnet_ids : { id = id }]
      securityGroupSelectorTerms = [{ id = aws_security_group.runners.id }]
      # Pods on these hosts are denied everything a NetworkPolicy does not
      # allow, and denials are logged.
      networkPolicy          = "DefaultDeny"
      networkPolicyEventLogs = "Enabled"
      ephemeralStorage       = { size = "80Gi", kmsKeyID = var.kms_key_id }
      tags                   = local.tags
    }
  }
}

resource "kubernetes_manifest" "node_pool" {
  manifest = {
    apiVersion = "karpenter.sh/v1"
    kind       = "NodePool"
    metadata   = { name = local.node_pool_name }
    spec = {
      template = {
        metadata = { labels = { (local.label.key) = local.label.value } }
        spec = {
          nodeClassRef = { group = "eks.amazonaws.com", kind = "NodeClass", name = local.node_pool_name }
          taints       = [{ key = local.label.key, value = local.label.value, effect = "NoSchedule" }]
          requirements = [
            { key = "karpenter.sh/capacity-type", operator = "In", values = ["on-demand"] },
            { key = "kubernetes.io/arch", operator = "In", values = ["amd64"] },
            { key = "eks.amazonaws.com/instance-cpu", operator = "In", values = [tostring(local.host_vcpus)] },
            { key = "eks.amazonaws.com/instance-memory", operator = "In", values = [tostring(local.host_gib * 1024)] },
            { key = "eks.amazonaws.com/instance-family", operator = "NotIn", values = local.unsandboxed_families },
          ]
        }
      }
      # max_hosts, as CPU and memory: Auto Mode adds hosts for pending runner
      # pods up to this, and removes a host only once it is empty.
      limits     = { cpu = tostring(var.max_hosts * local.host_vcpus), memory = "${var.max_hosts * local.host_gib}Gi" }
      disruption = { consolidationPolicy = "WhenEmpty", consolidateAfter = "10m" }
    }
  }

  depends_on = [kubernetes_manifest.node_class]
}

# ── Workspace volumes ───────────────────────────────────────────────────────

resource "kubernetes_storage_class_v1" "volumes" {
  metadata {
    name = local.storage_class
  }
  storage_provisioner    = "ebs.csi.eks.amazonaws.com"
  reclaim_policy         = "Retain"
  volume_binding_mode    = "WaitForFirstConsumer"
  allow_volume_expansion = true
  parameters = {
    type      = "gp3"
    encrypted = "true"
    kmsKeyId  = var.kms_key_id
  }
}

resource "kubernetes_manifest" "snapshot_class" {
  manifest = {
    apiVersion     = "snapshot.storage.k8s.io/v1"
    kind           = "VolumeSnapshotClass"
    metadata       = { name = local.storage_class }
    driver         = "ebs.csi.eks.amazonaws.com"
    deletionPolicy = "Retain"
  }
}

# ── The runners' namespace and network policy ───────────────────────────────

# Its Pod Security level comes from pod-security.tf: "restricted", or
# "baseline" with the admission policy there where pods get user namespaces,
# or "privileged" with the stricter admission policy there where a guest
# kernel needs a privileged init container (runtime.guest_user_namespaces).
resource "kubernetes_namespace_v1" "runners" {
  metadata {
    name   = var.namespace
    labels = merge(local.pod_security_labels, { "app.kubernetes.io/part-of" = "nexgile-cloud" })
  }
  depends_on = [kubernetes_manifest.pod_security_policy_binding]
}

# Auto Mode enforces NetworkPolicy once its controller is on.
resource "kubernetes_config_map_v1" "network_policy" {
  metadata {
    name      = "amazon-vpc-cni"
    namespace = "kube-system"
  }
  data = {
    "enable-network-policy-controller" = "true"
  }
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
# platform's subnets, other runners), and the cluster's DNS address. In: no rule here,
# so every gateway is closed to ingress. NetworkPolicies add up, so a rule
# letting runners in here would let every runner into every workspace's
# gateway; platform-api's kubernetes binding instead creates one policy per
# workspace (`<claim>-egress`, kubernetes-host.ts) that lets only that
# workspace's runners reach its gateways on the gateway port.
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
          except = [for c in local.network_rules.egress_denied_cidrs : c if !strcontains(c, ":")]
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

    # The cluster's DNS by its address (local.cluster_dns_cidr) and nothing
    # else on port 53. A selector of kube-dns pods in kube-system, which this
    # rule was first, matches nothing on Auto Mode: on staging every gateway
    # then refused every name as unresolved, and git got a 502 from its CONNECT
    # (16 December 2026).
    egress {
      to {
        ip_block {
          cidr = local.cluster_dns_cidr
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
    host_pool_id         = kubernetes_manifest.node_pool.manifest.metadata.name
    runtime_class_name   = var.runtime.runtime_class
    runner_identity      = aws_security_group.runners.id
    volume_storage_class = kubernetes_storage_class_v1.volumes.metadata[0].name
  }
}
