# Tests of the AWS cluster folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{}"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-node"
    }
  }
  mock_resource "aws_eks_cluster" {
    defaults = {
      endpoint              = "https://0123456789ABCDEF.gr7.us-east-2.eks.amazonaws.com"
      certificate_authority = [{ data = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t" }]
    }
  }
}

variables {
  env                 = "staging"
  kubernetes_version  = "1.37"
  subnet_ids          = ["subnet-0aaaaaaaaaaaaaaaa", "subnet-0bbbbbbbbbbbbbbbb"]
  kms_key_id          = "arn:aws:kms:us-east-2:111111111111:key/11111111-1111-1111-1111-111111111111"
  admin_identities    = ["arn:aws:iam::111111111111:role/nexgile-staging-break-glass"]
  deployer_identities = ["arn:aws:iam::111111111111:role/nexgile-staging-deploy"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "auto_mode_runs_the_nodes_with_only_its_system_pool" {
  command = plan

  assert {
    condition     = one(aws_eks_cluster.this.compute_config).enabled && one(aws_eks_cluster.this.compute_config).node_pools == toset(["system"])
    error_message = "Auto Mode runs the nodes; only its system pool is on, so workloads land on the modules' own node pools."
  }
  assert {
    condition     = one(one(aws_eks_cluster.this.storage_config).block_storage).enabled && one(one(aws_eks_cluster.this.kubernetes_network_config).elastic_load_balancing).enabled && !aws_eks_cluster.this.bootstrap_self_managed_addons
    error_message = "Auto Mode's volumes and load balancers are on, and no self-managed add-on is installed."
  }
  assert {
    condition     = aws_eks_cluster.this.version == "1.37" && aws_eks_cluster.this.name == "nexgile-staging"
    error_message = "The cluster is nexgile-<env> on the version asked, which has the microVM runtime class."
  }
  assert {
    condition     = toset(keys(aws_iam_role_policy_attachment.node)) == toset(["AmazonEKSWorkerNodeMinimalPolicy", "AmazonEC2ContainerRegistryPullOnly"])
    error_message = "Nodes may join and pull images, nothing more: pods get their rights from Pod Identity."
  }
  assert {
    condition = alltrue([
      for a in ["ec2:CreateLaunchTemplate", "ec2:RunInstances", "ec2:CreateFleet", "ec2:CreateVolume", "ec2:CreateNetworkInterface"] :
      contains(flatten([for s in data.aws_iam_policy_document.cluster_tags.statement : s.actions]), a)
    ])
    error_message = "Auto Mode may launch the NodeClasses' tagged instances, launch templates, volumes and interfaces: without it a pool with tags never starts a node."
  }
  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.cluster_tags.statement :
      anytrue([for c in s.condition : c.variable == (s.sid == "ModifyTagsOnClusterResources" ? "aws:ResourceTag/eks:eks-cluster-name" : "aws:RequestTag/eks:eks-cluster-name") && length(c.values) == 1 && contains(c.values, "$${aws:PrincipalTag/eks:eks-cluster-name}")])
    ])
    error_message = "Every statement of the tags policy is held to this cluster's own resources."
  }
}

run "the_api_answers_only_inside_the_network_by_default" {
  command = plan

  assert {
    condition     = one(aws_eks_cluster.this.vpc_config).endpoint_private_access && !one(aws_eks_cluster.this.vpc_config).endpoint_public_access
    error_message = "No public endpoint unless api_allowed_cidrs names one."
  }
  assert {
    condition     = one(aws_eks_cluster.this.access_config).authentication_mode == "API" && !one(aws_eks_cluster.this.access_config).bootstrap_cluster_creator_admin_permissions
    error_message = "Access entries only, and the creator gets no rights of its own."
  }
}

run "an_engineer_address_opens_the_public_endpoint_to_it_alone" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.7/32"]
  }

  assert {
    condition     = one(aws_eks_cluster.this.vpc_config).endpoint_public_access && one(aws_eks_cluster.this.vpc_config).public_access_cidrs == toset(["203.0.113.7/32"])
    error_message = "The public endpoint admits only the listed range."
  }
}

run "secrets_are_encrypted_with_the_data_key_and_every_log_is_kept" {
  command = plan

  assert {
    condition     = one(one(aws_eks_cluster.this.encryption_config).provider).key_arn == var.kms_key_id && one(aws_eks_cluster.this.encryption_config).resources == toset(["secrets"])
    error_message = "Kubernetes Secrets are encrypted with the data key."
  }
  assert {
    condition     = aws_eks_cluster.this.enabled_cluster_log_types == toset(["api", "audit", "authenticator", "controllerManager", "scheduler"]) && aws_cloudwatch_log_group.cluster.retention_in_days == 365
    error_message = "Every control-plane log is on and kept a year."
  }
  assert {
    condition     = !aws_eks_cluster.this.deletion_protection
    error_message = "Staging can be deleted."
  }
}

run "admins_get_the_cluster_and_the_deploy_identity_only_its_namespaces" {
  command = plan

  assert {
    condition     = endswith(aws_eks_access_policy_association.admin["admin-0"].policy_arn, "/AmazonEKSClusterAdminPolicy") && one(aws_eks_access_policy_association.admin["admin-0"].access_scope).type == "cluster"
    error_message = "admin_identities get cluster admin."
  }
  assert {
    condition     = endswith(aws_eks_access_policy_association.deployer["deployer-0"].policy_arn, "/AmazonEKSEditPolicy") && one(aws_eks_access_policy_association.deployer["deployer-0"].access_scope).namespaces == toset(["nexgile-platform-api"])
    error_message = "The deploy identity edits the services' namespaces only."
  }
  assert {
    condition     = length(aws_eks_access_entry.this) == 2 && aws_eks_access_entry.this["admin-0"].principal_arn == "arn:aws:iam::111111111111:role/nexgile-staging-break-glass" && aws_eks_access_entry.this["deployer-0"].principal_arn == "arn:aws:iam::111111111111:role/nexgile-staging-deploy"
    error_message = "One access entry per identity, and none for anyone else."
  }
}

run "the_secrets_driver_metrics_and_snapshots_are_installed" {
  command = plan

  assert {
    condition     = toset(keys(aws_eks_addon.this)) == toset(["aws-secrets-store-csi-driver-provider", "metrics-server", "snapshot-controller"])
    error_message = "Secrets mount as files through the CSI driver, the autoscaler has metrics, and volumes can be snapshotted."
  }
}

run "production_cannot_be_deleted" {
  command = plan
  variables {
    env                 = "production"
    admin_identities    = ["arn:aws:iam::222222222222:role/nexgile-production-break-glass"]
    deployer_identities = ["arn:aws:iam::222222222222:role/nexgile-production-deploy"]
  }

  assert {
    condition     = aws_eks_cluster.this.deletion_protection
    error_message = "Production's cluster has deletion protection."
  }
}

run "a_customer_s_cannot_be_deleted_either" {
  command = plan
  variables {
    env                 = "custshop1"
    admin_identities    = ["arn:aws:iam::222222222222:role/nexgile-production-break-glass"]
    deployer_identities = ["arn:aws:iam::222222222222:role/nexgile-production-deploy"]
  }

  assert {
    condition     = aws_eks_cluster.this.deletion_protection
    error_message = "A customer's cluster has deletion protection."
  }
}

run "an_identity_that_is_not_a_role_is_refused" {
  command = plan
  variables {
    admin_identities = ["break-glass"]
  }
  expect_failures = [aws_eks_cluster.this]
}

run "a_key_that_is_not_an_arn_is_refused" {
  command = plan
  variables {
    kms_key_id = "alias/nexgile-staging-data"
  }
  expect_failures = [aws_eks_cluster.this]
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.cluster_id == "nexgile-staging" && output.api_endpoint == "https://0123456789ABCDEF.gr7.us-east-2.eks.amazonaws.com" && output.ca_certificate == "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t"
    error_message = "The cluster's name, API and certificate authority come from EKS."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
