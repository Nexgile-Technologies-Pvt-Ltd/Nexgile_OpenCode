# Tests of the AWS runner-hosts folder (OPS-11 M2) on mocked aws and
# kubernetes providers: no account, no cluster.

mock_provider "aws" {
  mock_data "aws_eks_cluster" {
    defaults = {
      vpc_config = [{
        cluster_security_group_id = "sg-0c1c1c1c1c1c1c1c1"
        control_plane_egress_mode = ""
        endpoint_private_access   = true
        endpoint_public_access    = false
        public_access_cidrs       = []
        security_group_ids        = []
        subnet_ids                = []
        vpc_id                    = "vpc-0123456789abcdef0"
      }]
      compute_config = [{
        enabled       = true
        node_pools    = ["system"]
        node_role_arn = "arn:aws:iam::111111111111:role/nexgile-staging-node"
      }]
    }
  }
  mock_data "aws_subnet" {
    defaults = {
      vpc_id = "vpc-0123456789abcdef0"
    }
  }
  mock_resource "aws_security_group" {
    defaults = {
      id = "sg-0aaaaaaaaaaaaaaaa"
    }
  }
}

mock_provider "kubernetes" {}

variables {
  env          = "staging"
  cluster_id   = "nexgile-staging"
  subnet_ids   = ["subnet-0runner0000000000a", "subnet-0runner0000000000b"]
  subnet_cidrs = ["10.20.96.0/22", "10.20.100.0/22"]
  host_size    = "8-vcpu-32-gb"
  min_hosts    = 1
  max_hosts    = 4
  runtime = {
    isolation       = "microvm"
    runtime_class   = "isolated-sandbox"
    user_namespaces = false
  }
  kms_key_id         = "arn:aws:kms:us-east-2:111111111111:key/11111111-1111-1111-1111-111111111111"
  image_repository   = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/cloud-runner"
  ingress_identities = ["sg-0bbbbbbbbbbbbbbbb"]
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

run "runners_get_a_node_pool_of_their_own_in_the_runner_subnets" {
  command = plan

  assert {
    condition     = [for t in kubernetes_manifest.node_class.manifest.spec.subnetSelectorTerms : t.id] == ["subnet-0runner0000000000a", "subnet-0runner0000000000b"] && kubernetes_manifest.node_class.manifest.spec.securityGroupSelectorTerms[0].id == "sg-0aaaaaaaaaaaaaaaa"
    error_message = "The pool's hosts sit in the runner subnets, in the runners' security group alone."
  }
  assert {
    condition     = kubernetes_manifest.node_class.manifest.spec.role == "nexgile-staging-node" && kubernetes_manifest.node_class.manifest.spec.ephemeralStorage.kmsKeyID == var.kms_key_id
    error_message = "Hosts use the cluster's node role, and their disks the data key."
  }
  assert {
    condition     = kubernetes_manifest.node_pool.manifest.spec.template.spec.taints[0].key == "nexgile.com/host-pool" && kubernetes_manifest.node_pool.manifest.spec.template.spec.taints[0].effect == "NoSchedule" && kubernetes_manifest.node_pool.manifest.spec.template.metadata.labels["nexgile.com/host-pool"] == "runners"
    error_message = "Only pods that tolerate the runners' taint land on the pool (runner_settings.host_pool_label)."
  }
}

run "hosts_are_the_size_asked_and_never_more_than_max_hosts" {
  command = plan

  assert {
    condition     = one([for r in kubernetes_manifest.node_pool.manifest.spec.template.spec.requirements : r.values if r.key == "eks.amazonaws.com/instance-cpu"]) == ["8"] && one([for r in kubernetes_manifest.node_pool.manifest.spec.template.spec.requirements : r.values if r.key == "eks.amazonaws.com/instance-memory"]) == ["32768"]
    error_message = "host_size 8-vcpu-32-gb picks instances with 8 vCPUs and 32 GiB."
  }
  assert {
    condition     = kubernetes_manifest.node_pool.manifest.spec.limits.cpu == "32" && kubernetes_manifest.node_pool.manifest.spec.limits.memory == "128Gi"
    error_message = "The pool stops at max_hosts hosts' worth of CPU and memory."
  }
  assert {
    condition     = kubernetes_manifest.node_pool.manifest.spec.disruption.consolidationPolicy == "WhenEmpty"
    error_message = "Scale-in removes only hosts with no running runner."
  }
  assert {
    condition     = contains(one([for r in kubernetes_manifest.node_pool.manifest.spec.template.spec.requirements : r.values if r.key == "eks.amazonaws.com/instance-family"]), "r5a")
    error_message = "Families Auto Mode does not offer for Nitro Sandboxes are left out."
  }
}

run "only_platform_api_reaches_a_runner" {
  command = plan

  assert {
    condition     = toset(keys(aws_vpc_security_group_ingress_rule.from_platform)) == toset(["0:9100", "0:9101"]) && alltrue([for r in aws_vpc_security_group_ingress_rule.from_platform : r.referenced_security_group_id == "sg-0bbbbbbbbbbbbbbbb" && r.cidr_ipv4 == null])
    error_message = "platform-api's security group reaches the RPC and health ports, and no address range does."
  }
  assert {
    condition     = toset([for r in aws_vpc_security_group_egress_rule.platform_to_runners : "${r.security_group_id}>${r.referenced_security_group_id}:${r.from_port}"]) == toset(["sg-0bbbbbbbbbbbbbbbb>sg-0aaaaaaaaaaaaaaaa:9100", "sg-0bbbbbbbbbbbbbbbb>sg-0aaaaaaaaaaaaaaaa:9101"])
    error_message = "platform-api's security group may reach the runners on those two ports, and no other."
  }
  assert {
    condition     = kubernetes_network_policy_v1.runners.spec[0].ingress[0].from[0].namespace_selector[0].match_labels["kubernetes.io/metadata.name"] == "nexgile-platform-api" && toset([for p in kubernetes_network_policy_v1.runners.spec[0].ingress[0].ports : p.port]) == toset(["9100", "9101"])
    error_message = "The NetworkPolicy admits platform-api's pods only, on the RPC and health ports."
  }
}

run "a_runner_reaches_only_the_gateway_platform_internal_and_dns" {
  command = plan

  assert {
    condition     = length(kubernetes_network_policy_v1.runners.spec[0].egress) == 3 && kubernetes_network_policy_v1.runners.spec[0].egress[0].to[0].pod_selector[0].match_labels["app.kubernetes.io/name"] == "nexgile-egress-gateway" && kubernetes_network_policy_v1.runners.spec[0].egress[1].ports[0].port == "8081"
    error_message = "Out: the egress gateway, platform-api's internal listener and DNS; no collector until OPS-04 runs one."
  }
  assert {
    condition     = kubernetes_manifest.node_class.manifest.spec.networkPolicy == "DefaultDeny" && kubernetes_config_map_v1.network_policy.data["enable-network-policy-controller"] == "true"
    error_message = "Anything a NetworkPolicy does not allow is denied on the runners' hosts."
  }
  assert {
    condition     = toset(keys(aws_vpc_security_group_egress_rule.to_platform_internal)) == toset(["0"]) && aws_vpc_security_group_egress_rule.to_platform_internal["0"].referenced_security_group_id == "sg-0bbbbbbbbbbbbbbbb" && aws_vpc_security_group_egress_rule.to_platform_internal["0"].from_port == 8081
    error_message = "The hosts reach platform-api only on its internal listener."
  }
}

run "the_gateway_reaches_the_internet_but_no_denied_range" {
  command = plan

  assert {
    condition     = alltrue([for c in ["169.254.0.0/16", "10.20.0.0/20", "10.20.16.0/20", "10.20.96.0/22", "10.20.100.0/22"] : contains(kubernetes_network_policy_v1.gateway.spec[0].egress[0].to[0].ip_block[0].except, c)])
    error_message = "The gateway never reaches link-local and metadata, the platform's subnets or another runner."
  }
  assert {
    condition     = toset([for p in kubernetes_network_policy_v1.gateway.spec[0].egress[0].ports : p.port]) == toset(["80", "443"]) && toset(keys(aws_vpc_security_group_egress_rule.internet)) == toset(["80", "443"])
    error_message = "Out to the internet on 80 and 443 only (RUN-09)."
  }
  assert {
    condition     = kubernetes_network_policy_v1.gateway.spec[0].ingress[0].from[0].pod_selector[0].match_labels["app.kubernetes.io/name"] == "nexgile-runner"
    error_message = "Only runners reach the gateway."
  }
}

run "a_collector_is_allowed_once_one_runs" {
  command = plan
  variables {
    otlp_collector = { address = "otel-collector.nexgile-otel.svc.cluster.local", port = 4318 }
  }

  assert {
    condition     = length(kubernetes_network_policy_v1.runners.spec[0].egress) == 4 && kubernetes_network_policy_v1.runners.spec[0].egress[2].ports[0].port == "4318"
    error_message = "With OPS-04's collector, runners reach it on its OTLP/HTTP port."
  }
}

run "volumes_are_one_encrypted_ebs_volume_per_workspace" {
  command = plan

  assert {
    condition     = kubernetes_storage_class_v1.volumes.storage_provisioner == "ebs.csi.eks.amazonaws.com" && kubernetes_storage_class_v1.volumes.parameters["kmsKeyId"] == var.kms_key_id && kubernetes_storage_class_v1.volumes.parameters["encrypted"] == "true"
    error_message = "Workspace volumes are Auto Mode's EBS volumes, encrypted with the data key."
  }
  assert {
    condition     = kubernetes_storage_class_v1.volumes.reclaim_policy == "Retain" && kubernetes_manifest.snapshot_class.manifest.deletionPolicy == "Retain" && kubernetes_manifest.snapshot_class.manifest.driver == "ebs.csi.eks.amazonaws.com"
    error_message = "Deleting a claim or a snapshot object never deletes the data; OPS-11's provider deletes it once confirmed."
  }
  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "The runners' namespace enforces the restricted Pod Security Standard."
  }
}

run "a_sandboxed_runtime_is_refused_on_aws" {
  command = plan
  variables {
    runtime = { isolation = "sandboxed-runtime", runtime_class = "kata" }
  }
  expect_failures = [aws_security_group.runners]
}

run "user_namespaces_are_refused_on_aws" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = true }
  }
  expect_failures = [aws_security_group.runners]
}

run "an_identity_that_is_not_a_security_group_is_refused" {
  command = plan
  variables {
    ingress_identities = ["arn:aws:iam::111111111111:role/platform-api"]
  }
  expect_failures = [aws_security_group.runners]
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.host_pool_id == "nexgile-runners" && output.runtime_class_name == "isolated-sandbox" && output.runner_identity == "sg-0aaaaaaaaaaaaaaaa" && output.volume_storage_class == "nexgile-runner-volumes"
    error_message = "The pool, the runtime class, the runners' security group and the storage class."
  }
  assert {
    condition     = !output.runner_settings.user_namespaces && output.runner_settings.runtime_class == "isolated-sandbox"
    error_message = "OPS-11's provider leaves out hostUsers on AWS's microVM runtime."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
