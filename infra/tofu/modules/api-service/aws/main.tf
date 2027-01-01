# AWS implementation of the api-service module (OPS-02 M2, D2): the service
# on the environment's EKS Auto Mode cluster, on a node pool of its own (its
# own subnets, security group and taint), so it never shares a host with a
# runner or with another service. It runs as an EKS Pod Identity role and reads
# its secrets as files through the Secrets Store CSI driver, never through a
# Kubernetes Secret. A public service sits behind an internal Application Load
# Balancer that only CloudFront reaches, through a VPC origin
# (cdn-static-site/aws); OPS-13's edge limits are on CloudFront's web ACL,
# which alone sees the client's address.

data "aws_region" "current" {}

data "aws_eks_cluster" "this" {
  name = var.cluster_id
}

data "aws_subnet" "service" {
  id = var.subnet_ids[0]
}

# By position: on an environment's first apply the subnets do not exist yet.
data "aws_subnet" "private" {
  for_each = { for i, id in var.subnet_ids : tostring(i) => id }
  id       = each.value
}

data "aws_subnet" "internal_allowed" {
  for_each = { for i, id in var.internal_allowed_subnet_ids : tostring(i) => id }
  id       = each.value
}

data "aws_secretsmanager_secret" "refs" {
  for_each = local.file_secrets
  # An entry that is not a Secrets Manager ARN reads a placeholder, so the
  # provider's own check does not hide the security group's precondition,
  # which fails the plan with the reason.
  arn = can(regex("^arn:aws[a-z-]*:secretsmanager:", each.value)) ? each.value : "arn:aws:secretsmanager:us-east-1:000000000000:secret:refused"
}

data "aws_ec2_managed_prefix_list" "cloudfront" {
  count = var.public ? 1 : 0
  name  = "com.amazonaws.global.cloudfront.origin-facing"
}

locals {
  namespace = "nexgile-${var.name}"
  pool_name = "nexgile-${var.name}"
  # RUN-09's pod-security.yaml and runner-hosts/aws select platform-api's pods
  # by this label.
  labels          = { "app.kubernetes.io/name" = "nexgile-${var.name}", "app.kubernetes.io/part-of" = "nexgile-cloud" }
  selector        = { "app.kubernetes.io/name" = "nexgile-${var.name}" }
  host_pool_label = { key = "nexgile.com/host-pool", value = var.name }

  cluster_security_group_id = one(data.aws_eks_cluster.this.vpc_config).cluster_security_group_id
  node_role_arn             = one(data.aws_eks_cluster.this.compute_config).node_role_arn
  node_role_name            = element(split("/", local.node_role_arn), length(split("/", local.node_role_arn)) - 1)

  private_cidrs  = [for i in range(length(var.subnet_ids)) : data.aws_subnet.private[tostring(i)].cidr_block]
  internal_cidrs = [for i in range(length(var.internal_allowed_subnet_ids)) : data.aws_subnet.internal_allowed[tostring(i)].cidr_block]

  identity_arn  = var.identity == null ? aws_iam_role.service[0].arn : var.identity.id
  identity_name = element(split("/", local.identity_arn), length(split("/", local.identity_arn)) - 1)
  # The keys the service's secrets are encrypted with (the data key).
  secret_keys = distinct([for k, d in data.aws_secretsmanager_secret.refs : d.kms_key_id])
  # Every mount, by name: secret_refs and the internal listener's certificate
  # and key (the contract's secret_mounts). AWS mounts files only.
  file_secrets = { for k, m in local.secret_mounts : k => m.ref if m.as == "file" }

  # Load balancers and target groups take at most 32 characters.
  lb_name = trimsuffix(substr("nexgile-${var.env}-${var.name}", 0, 32), "-")

  # The pool stops at twice the pods' own CPU and memory at max_instances, for
  # each host's system pods and the room a rollout needs.
  pool_cpu    = max(4, ceil(2 * var.max_instances * var.cpu))
  pool_memory = max(8192, 2 * var.max_instances * var.memory_mb)

  # PostgreSQL in the private subnets (postgres/aws admits only allowed_from).
  database_port = 5432
  # Amazon SES's SMTP endpoint (D9), with STARTTLS.
  smtp_port = 587
}

# ── Identity: EKS Pod Identity ──────────────────────────────────────────────

data "aws_iam_policy_document" "pod_identity_trust" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

# A role of the service's own when no other module made one (object-storage
# makes platform-api's, which may read and write its buckets).
resource "aws_iam_role" "service" {
  count              = var.identity == null ? 1 : 0
  name               = "nexgile-${var.env}-${var.name}"
  assume_role_policy = data.aws_iam_policy_document.pod_identity_trust.json
  tags               = local.tags
}

# Its own secrets, and the key they are encrypted with, through Secrets
# Manager only. secrets/aws lets the same role read them in each secret's
# resource policy (its readers).
data "aws_iam_policy_document" "secrets" {
  count = length(local.file_secrets) > 0 ? 1 : 0
  statement {
    sid       = "ReadItsSecrets"
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = values(local.file_secrets)
  }
  statement {
    sid       = "DecryptItsSecrets"
    actions   = ["kms:Decrypt"]
    resources = local.secret_keys
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["secretsmanager.${data.aws_region.current.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "secrets" {
  count  = length(local.file_secrets) > 0 ? 1 : 0
  name   = "nexgile-${var.name}-secrets"
  role   = local.identity_name
  policy = data.aws_iam_policy_document.secrets[0].json
}

resource "aws_eks_pod_identity_association" "this" {
  cluster_name    = var.cluster_id
  namespace       = kubernetes_namespace_v1.this.metadata[0].name
  service_account = kubernetes_service_account_v1.this.metadata[0].name
  role_arn        = local.identity_arn
  tags            = local.tags
}

# ── Network: the hosts' security group ──────────────────────────────────────

resource "aws_security_group" "service" {
  name        = "nexgile-${var.env}-${var.name}"
  description = "nexgile ${var.env}: ${var.name} hosts (OPS-02 api-service)"
  vpc_id      = data.aws_subnet.service.vpc_id
  tags        = merge(local.tags, { Name = "nexgile-${var.env}-${var.name}" })

  lifecycle {
    precondition {
      condition     = var.identity == null || can(regex("^arn:aws[a-z-]*:iam::[0-9]{12}:role/", var.identity.id))
      error_message = "On AWS, identity is an IAM role that trusts EKS Pod Identity: { id = <role ARN> } (object-storage's platform_api_identity)."
    }
    precondition {
      condition     = !var.public || (var.origin_host_name != null && var.certificate_id != null)
      error_message = "On AWS, a public service needs origin_host_name and certificate_id: CloudFront reaches its internal load balancer by that name, and checks that certificate."
    }
    precondition {
      condition     = var.certificate_id == null || can(regex("^arn:aws[a-z-]*:acm:${data.aws_region.current.region}:[0-9]{12}:certificate/", var.certificate_id))
      error_message = "On AWS, certificate_id is an ACM certificate in the service's own region (dns-tls's certificate_ids for origin_host_name, not one of its cdn_certificate_names)."
    }
    precondition {
      condition     = alltrue([for k, m in local.secret_mounts : can(regex("^arn:aws[a-z-]*:secretsmanager:", m.ref)) && m.as == "file"])
      error_message = "On AWS, secret_refs and internal_tls are Secrets Manager ARNs (the secrets module's secret_refs), each mounted as a file: the Secrets Store CSI driver mounts files, and no Kubernetes Secret holds a value."
    }
    precondition {
      condition     = var.public || alltrue([for c in var.allowed_callers : startswith(c, "sg-")])
      error_message = "On AWS, allowed_callers are security group ids (sg-...): another api-service's service_identity."
    }
  }
}

# The control plane reaches each host's kubelet.
resource "aws_vpc_security_group_ingress_rule" "from_control_plane" {
  security_group_id            = aws_security_group.service.id
  description                  = "EKS control plane to the kubelet"
  referenced_security_group_id = local.cluster_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 10250
  to_port                      = 10250
  tags                         = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "within_pool" {
  security_group_id            = aws_security_group.service.id
  description                  = "${var.name} hosts to each other"
  referenced_security_group_id = aws_security_group.service.id
  ip_protocol                  = "-1"
  tags                         = local.tags
}

resource "aws_vpc_security_group_egress_rule" "within_pool" {
  security_group_id            = aws_security_group.service.id
  description                  = "${var.name} hosts to each other"
  referenced_security_group_id = aws_security_group.service.id
  ip_protocol                  = "-1"
  tags                         = local.tags
}

# The public listener, from the load balancer only.
resource "aws_vpc_security_group_ingress_rule" "from_load_balancer" {
  count                        = var.public ? 1 : 0
  security_group_id            = aws_security_group.service.id
  description                  = "The load balancer to the ${var.name} listener"
  referenced_security_group_id = aws_security_group.load_balancer[0].id
  ip_protocol                  = "tcp"
  from_port                    = var.port
  to_port                      = var.port
  tags                         = local.tags
}

# A service that is not public: its callers' groups only, and the callers may
# reach it (by position: the groups may not exist yet at plan).
resource "aws_vpc_security_group_ingress_rule" "from_callers" {
  for_each                     = var.public ? {} : { for i, g in var.allowed_callers : tostring(i) => g }
  security_group_id            = aws_security_group.service.id
  description                  = "An allowed caller to the ${var.name} listener"
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = var.port
  to_port                      = var.port
  tags                         = local.tags
}

resource "aws_vpc_security_group_egress_rule" "callers_to_service" {
  for_each                     = var.public ? {} : { for i, g in var.allowed_callers : tostring(i) => g }
  security_group_id            = each.value
  description                  = "To the nexgile ${var.env} ${var.name} listener"
  referenced_security_group_id = aws_security_group.service.id
  ip_protocol                  = "tcp"
  from_port                    = var.port
  to_port                      = var.port
  tags                         = local.tags
}

# The internal listener (PLT-15's runner API, /metrics), from the runner and
# collector subnets only; never from the load balancer.
resource "aws_vpc_security_group_ingress_rule" "internal" {
  for_each          = { for i, id in var.internal_allowed_subnet_ids : tostring(i) => id }
  security_group_id = aws_security_group.service.id
  description       = "internal_allowed_subnet_ids to the ${var.name} internal listener"
  cidr_ipv4         = local.internal_cidrs[tonumber(each.key)]
  ip_protocol       = "tcp"
  from_port         = var.internal_port
  to_port           = var.internal_port
  tags              = local.tags
}

# The Kubernetes API (platform-api's runner provider, OPS-11) and the cluster's
# DNS.
resource "aws_vpc_security_group_egress_rule" "to_cluster" {
  for_each                     = { api = ["tcp", 443], dns_udp = ["udp", 53], dns_tcp = ["tcp", 53] }
  security_group_id            = aws_security_group.service.id
  description                  = "${var.name} hosts to the cluster (${each.key})"
  referenced_security_group_id = local.cluster_security_group_id
  ip_protocol                  = each.value[0]
  from_port                    = each.value[1]
  to_port                      = each.value[1]
  tags                         = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "cluster_from_service" {
  for_each                     = { api = ["tcp", 443], dns_udp = ["udp", 53], dns_tcp = ["tcp", 53] }
  security_group_id            = local.cluster_security_group_id
  description                  = "nexgile ${var.env} ${var.name} hosts to the cluster (${each.key})"
  referenced_security_group_id = aws_security_group.service.id
  ip_protocol                  = each.value[0]
  from_port                    = each.value[1]
  to_port                      = each.value[1]
  tags                         = local.tags
}

resource "aws_vpc_security_group_egress_rule" "to_database" {
  for_each          = var.database_access ? { for i, id in var.subnet_ids : tostring(i) => id } : {}
  security_group_id = aws_security_group.service.id
  description       = "${var.name} to PostgreSQL in the private subnets"
  cidr_ipv4         = local.private_cidrs[tonumber(each.key)]
  ip_protocol       = "tcp"
  from_port         = local.database_port
  to_port           = local.database_port
  tags              = local.tags
}

# Out through the NAT's fixed addresses: HTTPS from every host (image pulls,
# AWS's endpoints, Pod Identity), and, with internet_egress, SMTP to Amazon
# SES for the service. Runners are reached through runner-hosts' own rules.
# Reason: platform-api calls GitHub, the sign-in server, billing and the image
# registry and sends mail through SES, and the hosts pull images and reach AWS's
# endpoints, through the NAT. Owner: dev170. Exception row: 1.
#trivy:ignore:AWS-0104:exp:2027-03-09
resource "aws_vpc_security_group_egress_rule" "internet" {
  for_each          = toset(var.internet_egress ? ["443", tostring(local.smtp_port)] : ["443"])
  security_group_id = aws_security_group.service.id
  description       = "${var.name} hosts to the internet through the NAT on ${each.key}"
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
    metadata   = { name = local.pool_name }
    spec = {
      role                       = local.node_role_name
      subnetSelectorTerms        = [for id in var.subnet_ids : { id = id }]
      securityGroupSelectorTerms = [{ id = aws_security_group.service.id }]
      # Pod traffic is held by the security group above, out, and by the
      # NetworkPolicy below, in.
      networkPolicy    = "DefaultAllow"
      ephemeralStorage = { size = "40Gi" }
      tags             = local.tags
    }
  }
}

resource "kubernetes_manifest" "node_pool" {
  manifest = {
    apiVersion = "karpenter.sh/v1"
    kind       = "NodePool"
    metadata   = { name = local.pool_name }
    spec = {
      template = {
        metadata = { labels = { (local.host_pool_label.key) = local.host_pool_label.value } }
        spec = {
          nodeClassRef = { group = "eks.amazonaws.com", kind = "NodeClass", name = local.pool_name }
          taints       = [{ key = local.host_pool_label.key, value = local.host_pool_label.value, effect = "NoSchedule" }]
          requirements = [
            { key = "karpenter.sh/capacity-type", operator = "In", values = ["on-demand"] },
            { key = "kubernetes.io/arch", operator = "In", values = ["amd64"] },
            { key = "eks.amazonaws.com/instance-category", operator = "In", values = ["c", "m", "r"] },
            { key = "eks.amazonaws.com/instance-generation", operator = "Gt", values = ["5"] },
          ]
        }
      }
      limits     = { cpu = tostring(local.pool_cpu), memory = "${local.pool_memory}Mi" }
      disruption = { consolidationPolicy = "WhenEmptyOrUnderutilized", consolidateAfter = "5m" }
    }
  }

  depends_on = [kubernetes_manifest.node_class]
}

# ── The service ─────────────────────────────────────────────────────────────

resource "kubernetes_namespace_v1" "this" {
  metadata {
    name = local.namespace
    labels = {
      "pod-security.kubernetes.io/enforce" = "restricted"
      "app.kubernetes.io/part-of"          = "nexgile-cloud"
    }
  }
}

# Its token lets OPS-11's runner provider call the Kubernetes API once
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

# Each secret, by its ARN, as /run/secrets/nexgile/<NAME> (Pod Identity's role reads it).
resource "kubernetes_manifest" "secrets" {
  count = length(local.file_secrets) > 0 ? 1 : 0
  manifest = {
    apiVersion = "secrets-store.csi.x-k8s.io/v1"
    kind       = "SecretProviderClass"
    metadata   = { name = var.name, namespace = kubernetes_namespace_v1.this.metadata[0].name }
    spec = {
      provider = "aws"
      parameters = {
        usePodIdentity = "true"
        region         = data.aws_region.current.region
        objects        = yamlencode([for k, ref in local.file_secrets : { objectName = ref, objectType = "secretsmanager", objectAlias = k }])
      }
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

        # Spread over the zones (two in production, OPS-02 step 3).
        topology_spread_constraint {
          max_skew           = 1
          topology_key       = "topology.kubernetes.io/zone"
          when_unsatisfiable = "DoNotSchedule"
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

  depends_on = [kubernetes_manifest.node_pool, kubernetes_manifest.secrets, aws_eks_pod_identity_association.this]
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
# only. Out is the security group's.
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

# ── The internal load balancer, which only CloudFront reaches ───────────────

resource "aws_security_group" "load_balancer" {
  count       = var.public ? 1 : 0
  name        = "nexgile-${var.env}-${var.name}-lb"
  description = "nexgile ${var.env}: the ${var.name} internal load balancer; in from CloudFront only"
  vpc_id      = data.aws_subnet.service.vpc_id
  tags        = merge(local.tags, { Name = "nexgile-${var.env}-${var.name}-lb" })
}

# CloudFront's VPC origin, from its origin-facing addresses. The load balancer
# has no internet address, so no other distribution can reach it.
resource "aws_vpc_security_group_ingress_rule" "load_balancer_from_cloudfront" {
  count             = var.public ? 1 : 0
  security_group_id = aws_security_group.load_balancer[0].id
  description       = "The CloudFront VPC origin over HTTPS"
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront[0].id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  tags              = local.tags
}

resource "aws_vpc_security_group_egress_rule" "load_balancer_to_service" {
  count                        = var.public ? 1 : 0
  security_group_id            = aws_security_group.load_balancer[0].id
  description                  = "The load balancer to the ${var.name} listener"
  referenced_security_group_id = aws_security_group.service.id
  ip_protocol                  = "tcp"
  from_port                    = var.port
  to_port                      = var.port
  tags                         = local.tags
}

resource "aws_lb" "this" {
  count                      = var.public ? 1 : 0
  name                       = local.lb_name
  internal                   = true
  load_balancer_type         = "application"
  subnets                    = var.subnet_ids
  security_groups            = [aws_security_group.load_balancer[0].id]
  idle_timeout               = var.lb_idle_timeout_seconds
  drop_invalid_header_fields = true
  enable_deletion_protection = var.env == "production" || startswith(var.env, "cust")
  tags                       = local.tags
}

resource "aws_lb_target_group" "this" {
  count                = var.public ? 1 : 0
  name                 = local.lb_name
  port                 = var.port
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = data.aws_subnet.service.vpc_id
  deregistration_delay = 30

  health_check {
    path                = var.readiness_path
    port                = "traffic-port"
    matcher             = "200"
    interval            = 10
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }

  # Auto Mode's load balancer controller registers pods only in target groups
  # tagged with its cluster.
  tags = merge(local.tags, { "eks:eks-cluster-name" = var.cluster_id })
}

resource "aws_lb_listener" "https" {
  count             = var.public ? 1 : 0
  load_balancer_arn = aws_lb.this[0].arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_id
  tags              = local.tags

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.this[0].arn
  }
}

# Auto Mode keeps the target group's targets to the service's ready pods.
resource "kubernetes_manifest" "target_group_binding" {
  count = var.public ? 1 : 0
  manifest = {
    apiVersion = "eks.amazonaws.com/v1"
    kind       = "TargetGroupBinding"
    metadata   = { name = var.name, namespace = kubernetes_namespace_v1.this.metadata[0].name }
    spec = {
      serviceRef     = { name = kubernetes_service_v1.this.metadata[0].name, port = var.port }
      targetGroupARN = aws_lb_target_group.this[0].arn
      targetType     = "ip"
    }
  }
}

locals {
  outputs = {
    public_url       = var.public ? "https://${var.origin_host_name}" : null
    load_balancer    = var.public ? { id = aws_lb.this[0].arn } : null
    internal_address = "${var.name}.${local.namespace}.svc.cluster.local:${var.internal_port}"
    service_identity = aws_security_group.service.id
  }
}
