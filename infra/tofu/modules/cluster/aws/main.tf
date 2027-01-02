# AWS implementation of the cluster module (OPS-02 M2, D2): an EKS Auto Mode
# cluster. Auto Mode runs the nodes, their storage driver and load balancer
# controller, and installs the microVM runtime classes (Nitro Sandboxes,
# Kubernetes 1.36 or later) that runner-hosts uses. Only Auto Mode's own
# system pool is on: api-service and runner-hosts add node pools with their own
# subnets and security groups, so nothing else shares a node with a runner or
# with platform-api.

data "aws_partition" "current" {}

locals {
  partition      = data.aws_partition.current.partition
  managed_policy = "arn:${local.partition}:iam::aws:policy"
  access_policy  = "arn:${local.partition}:eks::aws:cluster-access-policy"
  # Every control-plane log, kept a year in CloudWatch.
  log_types = ["api", "audit", "authenticator", "controllerManager", "scheduler"]
  # The Secrets Store CSI driver with AWS's provider mounts Secrets Manager
  # entries as files (api-service, through EKS Pod Identity), the metrics
  # server feeds the horizontal pod autoscaler, and the snapshot controller
  # takes workspace volume snapshots (OPS-06). EKS picks each add-on's version
  # for the cluster's Kubernetes version.
  addons = ["aws-secrets-store-csi-driver-provider", "metrics-server", "snapshot-controller"]
}

data "aws_iam_policy_document" "cluster_trust" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "Service"
      identifiers = ["eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "cluster" {
  name               = "${local.cluster_name}-cluster"
  assume_role_policy = data.aws_iam_policy_document.cluster_trust.json
  tags               = local.tags
}

# What Auto Mode needs to run nodes, volumes, load balancers and networking.
resource "aws_iam_role_policy_attachment" "cluster" {
  for_each   = toset(["AmazonEKSClusterPolicy", "AmazonEKSComputePolicy", "AmazonEKSBlockStoragePolicy", "AmazonEKSLoadBalancingPolicy", "AmazonEKSNetworkingPolicy"])
  role       = aws_iam_role.cluster.name
  policy_arn = "${local.managed_policy}/${each.key}"
}

# The data key: envelope encryption of Kubernetes Secrets, and the volumes
# Auto Mode creates (runner-hosts' StorageClass names the key).
data "aws_iam_policy_document" "cluster_key" {
  statement {
    sid       = "UseTheDataKey"
    actions   = ["kms:Encrypt", "kms:Decrypt", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:DescribeKey"]
    resources = [var.kms_key_id]
  }
  statement {
    sid       = "GrantTheDataKeyToVolumes"
    actions   = ["kms:CreateGrant", "kms:ListGrants", "kms:RevokeGrant"]
    resources = [var.kms_key_id]
    condition {
      test     = "Bool"
      variable = "kms:GrantIsForAWSResource"
      values   = ["true"]
    }
  }
}

resource "aws_iam_role_policy" "cluster_key" {
  name   = "data-key"
  role   = aws_iam_role.cluster.id
  policy = data.aws_iam_policy_document.cluster_key.json
}

# The modules' NodeClasses (api-service, runner-hosts) put the environment's
# tags on their instances, launch templates, volumes and interfaces, which
# Auto Mode's managed policies do not allow: without this, a NodeClass stays
# "CreateLaunchTemplateAuthCheckFailed" and its pool never starts a node
# (staging, 2026-12-16). AWS's documented policy for user-defined tags
# (docs.aws.amazon.com/eks/latest/userguide/auto-cluster-iam-role.html),
# each statement held to this cluster's own resources by its eks:eks-cluster-name tag.
locals {
  this_cluster = "$${aws:PrincipalTag/eks:eks-cluster-name}"
}

data "aws_iam_policy_document" "cluster_tags" {
  statement {
    sid       = "Compute"
    actions   = ["ec2:CreateFleet", "ec2:RunInstances", "ec2:CreateLaunchTemplate"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/eks:eks-cluster-name"
      values   = [local.this_cluster]
    }
    condition {
      test     = "StringLike"
      variable = "aws:RequestTag/eks:kubernetes-node-class-name"
      values   = ["*"]
    }
    condition {
      test     = "StringLike"
      variable = "aws:RequestTag/eks:kubernetes-node-pool-name"
      values   = ["*"]
    }
  }
  statement {
    sid       = "Storage"
    actions   = ["ec2:CreateVolume", "ec2:CreateSnapshot"]
    resources = ["arn:${local.partition}:ec2:*:*:volume/*", "arn:${local.partition}:ec2:*:*:snapshot/*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/eks:eks-cluster-name"
      values   = [local.this_cluster]
    }
  }
  statement {
    sid       = "Networking"
    actions   = ["ec2:CreateNetworkInterface"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/eks:eks-cluster-name"
      values   = [local.this_cluster]
    }
    condition {
      test     = "StringLike"
      variable = "aws:RequestTag/eks:kubernetes-cni-node-name"
      values   = ["*"]
    }
  }
  statement {
    sid       = "LoadBalancer"
    actions   = ["elasticloadbalancing:CreateLoadBalancer", "elasticloadbalancing:CreateTargetGroup", "elasticloadbalancing:CreateListener", "elasticloadbalancing:CreateRule", "ec2:CreateSecurityGroup"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/eks:eks-cluster-name"
      values   = [local.this_cluster]
    }
  }
  statement {
    sid       = "ShieldProtection"
    actions   = ["shield:CreateProtection"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/eks:eks-cluster-name"
      values   = [local.this_cluster]
    }
  }
  statement {
    sid       = "ShieldTagResource"
    actions   = ["shield:TagResource"]
    resources = ["arn:${local.partition}:shield::*:protection/*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/eks:eks-cluster-name"
      values   = [local.this_cluster]
    }
  }
  statement {
    sid       = "ModifyTagsOnClusterResources"
    actions   = ["ec2:CreateTags", "ec2:DeleteTags", "elasticloadbalancing:AddTags", "elasticloadbalancing:RemoveTags"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/eks:eks-cluster-name"
      values   = [local.this_cluster]
    }
  }
}

resource "aws_iam_role_policy" "cluster_tags" {
  name   = "user-defined-tags"
  role   = aws_iam_role.cluster.id
  policy = data.aws_iam_policy_document.cluster_tags.json
}

data "aws_iam_policy_document" "node_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

# The nodes' own role: join the cluster and pull images, nothing else. Pods
# get their rights from EKS Pod Identity, never from the node.
resource "aws_iam_role" "node" {
  name               = "${local.cluster_name}-node"
  assume_role_policy = data.aws_iam_policy_document.node_trust.json
  tags               = local.tags
}

resource "aws_iam_role_policy_attachment" "node" {
  for_each   = toset(["AmazonEKSWorkerNodeMinimalPolicy", "AmazonEC2ContainerRegistryPullOnly"])
  role       = aws_iam_role.node.name
  policy_arn = "${local.managed_policy}/${each.key}"
}

resource "aws_cloudwatch_log_group" "cluster" {
  name              = "/aws/eks/${local.cluster_name}/cluster"
  retention_in_days = 365
  tags              = local.tags
}

resource "aws_eks_cluster" "this" {
  name                          = local.cluster_name
  role_arn                      = aws_iam_role.cluster.arn
  version                       = var.kubernetes_version
  bootstrap_self_managed_addons = false
  deletion_protection           = var.env == "production" || startswith(var.env, "cust")
  enabled_cluster_log_types     = local.log_types

  # Access entries only (below); whoever creates the cluster gets no rights.
  access_config {
    authentication_mode                         = "API"
    bootstrap_cluster_creator_admin_permissions = false
  }

  compute_config {
    enabled       = true
    node_pools    = ["system"]
    node_role_arn = aws_iam_role.node.arn
  }

  kubernetes_network_config {
    elastic_load_balancing {
      enabled = true
    }
  }

  storage_config {
    block_storage {
      enabled = true
    }
  }

  encryption_config {
    resources = ["secrets"]
    provider {
      key_arn = var.kms_key_id
    }
  }

  vpc_config {
    subnet_ids              = var.subnet_ids
    endpoint_private_access = true
    endpoint_public_access  = length(var.api_allowed_cidrs) > 0
    public_access_cidrs     = length(var.api_allowed_cidrs) > 0 ? var.api_allowed_cidrs : null
  }

  upgrade_policy {
    support_type = "STANDARD"
  }

  zonal_shift_config {
    enabled = true
  }

  tags = local.tags

  lifecycle {
    precondition {
      condition     = alltrue([for i in concat(var.admin_identities, var.deployer_identities) : can(regex("^arn:aws[a-z-]*:iam::[0-9]{12}:role/", i))])
      error_message = "On AWS, admin_identities and deployer_identities list IAM role ARNs (arn:aws:iam::<account>:role/...)."
    }
    precondition {
      condition     = can(regex("^arn:aws[a-z-]*:kms:", var.kms_key_id))
      error_message = "On AWS, kms_key_id is the data key's ARN (the kms module's key_ids[\"data\"])."
    }
  }

  depends_on = [
    aws_iam_role_policy_attachment.cluster,
    aws_iam_role_policy.cluster_key,
    aws_cloudwatch_log_group.cluster,
  ]
}

# Keyed by role and position: on an environment's first apply the deploy role
# does not exist yet, and the plan must still know how many entries there are.
locals {
  identities = merge(
    { for i, arn in var.admin_identities : "admin-${i}" => arn },
    { for i, arn in var.deployer_identities : "deployer-${i}" => arn },
  )
}

resource "aws_eks_access_entry" "this" {
  for_each      = local.identities
  cluster_name  = aws_eks_cluster.this.name
  principal_arn = each.value
  type          = "STANDARD"
  tags          = local.tags
}

resource "aws_eks_access_policy_association" "admin" {
  for_each      = { for k, arn in local.identities : k => arn if startswith(k, "admin-") }
  cluster_name  = aws_eks_cluster.this.name
  principal_arn = aws_eks_access_entry.this[each.key].principal_arn
  policy_arn    = "${local.access_policy}/AmazonEKSClusterAdminPolicy"
  access_scope {
    type = "cluster"
  }
}

# The deploy identity changes workloads in the services' namespaces only.
resource "aws_eks_access_policy_association" "deployer" {
  for_each      = { for k, arn in local.identities : k => arn if startswith(k, "deployer-") }
  cluster_name  = aws_eks_cluster.this.name
  principal_arn = aws_eks_access_entry.this[each.key].principal_arn
  policy_arn    = "${local.access_policy}/AmazonEKSEditPolicy"
  access_scope {
    type       = "namespace"
    namespaces = var.deployer_namespaces
  }
}

resource "aws_eks_addon" "this" {
  for_each                    = toset(local.addons)
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = each.key
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"
  tags                        = local.tags
}

locals {
  outputs = {
    cluster_id     = aws_eks_cluster.this.name
    api_endpoint   = aws_eks_cluster.this.endpoint
    ca_certificate = aws_eks_cluster.this.certificate_authority[0].data
  }
}
