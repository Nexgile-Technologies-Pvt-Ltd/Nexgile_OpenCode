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
      kubernetes_network_config = [{
        elastic_load_balancing = [{ enabled = true }]
        ip_family              = "ipv4"
        service_ipv4_cidr      = "172.20.0.0/16"
        service_ipv6_cidr      = ""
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

run "a_runner_reaches_only_the_gateway_and_platform_internal" {
  command = plan

  assert {
    condition     = length(kubernetes_network_policy_v1.runners.spec[0].egress) == 2 && alltrue([for e in kubernetes_network_policy_v1.runners.spec[0].egress : alltrue([for p in e.ports : p.port != "53"])]) && kubernetes_network_policy_v1.runners.spec[0].egress[0].to[0].pod_selector[0].match_labels["app.kubernetes.io/name"] == "nexgile-egress-gateway" && kubernetes_network_policy_v1.runners.spec[0].egress[1].ports[0].port == "8081"
    error_message = "Out: the egress gateway and platform-api's internal listener; no DNS, since runner pods have no resolver; no collector until OPS-04 runs one."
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
    condition     = length(kubernetes_network_policy_v1.gateway.spec[0].ingress) == 0 && contains(kubernetes_network_policy_v1.gateway.spec[0].policy_types, "Ingress")
    error_message = "The module lets no pod into a gateway: NetworkPolicies add up, so a rule here would let every runner into every workspace's gateway. platform-api's binding adds one policy per workspace for its own runners."
  }
  assert {
    condition     = contains(kubernetes_network_policy_v1.gateway.spec[0].policy_types, "Egress") && length(kubernetes_network_policy_v1.gateway.spec[0].egress) == 2
    error_message = "The gateway's way out stays as it was: the internet on 80 and 443 outside the denied ranges, and DNS."
  }
  assert {
    condition = (
      length(kubernetes_network_policy_v1.gateway.spec[0].egress[1].to) == 1 &&
      kubernetes_network_policy_v1.gateway.spec[0].egress[1].to[0].ip_block[0].cidr == "172.20.0.10/32" &&
      length(coalesce(kubernetes_network_policy_v1.gateway.spec[0].egress[1].to[0].ip_block[0].except, [])) == 0 &&
      length(kubernetes_network_policy_v1.gateway.spec[0].egress[1].to[0].pod_selector) == 0 &&
      length(kubernetes_network_policy_v1.gateway.spec[0].egress[1].to[0].namespace_selector) == 0
    )
    error_message = "The gateway asks the cluster's DNS by its address, the tenth of the service range: EKS Auto Mode has no kube-dns pod or Service for a selector to match, and a gateway that resolves nothing refuses every name."
  }
  assert {
    condition     = toset([for p in kubernetes_network_policy_v1.gateway.spec[0].egress[1].ports : "${p.protocol}/${p.port}"]) == toset(["UDP/53", "TCP/53"])
    error_message = "To the cluster's DNS on port 53 only, UDP and TCP."
  }
}

run "a_collector_is_allowed_once_one_runs" {
  command = plan
  variables {
    otlp_collector = { address = "otel-collector.nexgile-otel.svc.cluster.local", port = 4318 }
  }

  assert {
    condition     = length(kubernetes_network_policy_v1.runners.spec[0].egress) == 3 && kubernetes_network_policy_v1.runners.spec[0].egress[2].ports[0].port == "4318"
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

run "platform_api_gets_the_runner_providers_verbs_and_no_more" {
  command = plan

  assert {
    condition = toset(flatten([for r in kubernetes_role_v1.runner_provider.rule : [for g in r.api_groups : [for res in r.resources : [for v in r.verbs : "${g}/${res}:${v}"]]]])) == toset([
      "/pods:get", "/pods:list", "/pods:create", "/pods:delete",
      "/configmaps:get", "/configmaps:list", "/configmaps:create", "/configmaps:delete",
      "/services:get", "/services:create", "/services:delete",
      "networking.k8s.io/networkpolicies:get", "networking.k8s.io/networkpolicies:create", "networking.k8s.io/networkpolicies:update",
      "/secrets:create", "/secrets:update", "/secrets:delete",
      "/persistentvolumeclaims:get", "/persistentvolumeclaims:create", "/persistentvolumeclaims:delete",
      "snapshot.storage.k8s.io/volumesnapshots:get", "snapshot.storage.k8s.io/volumesnapshots:list", "snapshot.storage.k8s.io/volumesnapshots:create", "snapshot.storage.k8s.io/volumesnapshots:delete",
    ])
    error_message = "The Role grants what kubernetes-host.ts calls and nothing else: no watch, patch, exec or logs, Secrets are never read back, claims are never listed, and no NetworkPolicy is listed or deleted (its claim's garbage collection deletes it)."
  }
  assert {
    condition     = kubernetes_role_v1.runner_provider.metadata[0].namespace == "nexgile-runners" && kubernetes_role_binding_v1.runner_provider.metadata[0].namespace == "nexgile-runners"
    error_message = "The Role and its binding hold in the runners' namespace only."
  }
  assert {
    condition     = length(kubernetes_role_binding_v1.runner_provider.subject) == 1 && kubernetes_role_binding_v1.runner_provider.subject[0].kind == "ServiceAccount" && kubernetes_role_binding_v1.runner_provider.subject[0].name == "platform-api" && kubernetes_role_binding_v1.runner_provider.subject[0].namespace == "nexgile-platform-api"
    error_message = "Only platform-api's service account (api-service's) gets the Role."
  }
  assert {
    condition     = kubernetes_role_binding_v1.runner_provider.role_ref[0].kind == "Role" && kubernetes_role_binding_v1.runner_provider.role_ref[0].name == kubernetes_role_v1.runner_provider.metadata[0].name
    error_message = "The binding names the Role, not a ClusterRole."
  }
}

run "retained_disks_are_released_with_get_and_patch_only" {
  command = plan

  assert {
    condition = toset(flatten([for r in kubernetes_cluster_role_v1.runner_volume_reclaim.rule : [for g in r.api_groups : [for res in r.resources : [for v in r.verbs : "${g}/${res}:${v}"]]]])) == toset([
      "/persistentvolumes:get", "/persistentvolumes:patch",
      "snapshot.storage.k8s.io/volumesnapshotcontents:get", "snapshot.storage.k8s.io/volumesnapshotcontents:patch",
    ])
    error_message = "Cluster-wide, the provider may only read and patch persistent volumes and snapshot contents (RUNNER_K8S_RECLAIM=retain)."
  }
  assert {
    condition     = length(kubernetes_cluster_role_binding_v1.runner_volume_reclaim.subject) == 1 && kubernetes_cluster_role_binding_v1.runner_volume_reclaim.subject[0].name == "platform-api" && kubernetes_cluster_role_binding_v1.runner_volume_reclaim.subject[0].namespace == "nexgile-platform-api" && kubernetes_cluster_role_binding_v1.runner_volume_reclaim.role_ref[0].name == "nexgile-runner-volume-reclaim"
    error_message = "Only platform-api's service account may release a retained disk."
  }
}

run "an_admission_policy_narrows_what_rbac_cannot" {
  command = plan

  assert {
    condition     = kubernetes_manifest.provider_policy.manifest.kind == "ValidatingAdmissionPolicy" && kubernetes_manifest.provider_policy.manifest.metadata.name == "nexgile-runner-provider" && kubernetes_manifest.provider_policy.manifest.spec.failurePolicy == "Fail"
    error_message = "A ValidatingAdmissionPolicy that fails closed."
  }
  assert {
    condition     = [for c in kubernetes_manifest.provider_policy.manifest.spec.matchConditions : c.expression] == ["request.userInfo.username == 'system:serviceaccount:nexgile-platform-api:platform-api'"]
    error_message = "It judges platform-api's service account alone, the identity platform-access.tf's Role and ClusterRole are bound to."
  }
  assert {
    condition = toset(flatten([for r in kubernetes_manifest.provider_policy.manifest.spec.matchConstraints.resourceRules : [for g in r.apiGroups : [for res in r.resources : [for op in r.operations : "${g}/${res}:${op}"]]]])) == toset([
      "/persistentvolumes:CREATE", "/persistentvolumes:UPDATE", "/persistentvolumes:DELETE",
      "snapshot.storage.k8s.io/volumesnapshotcontents:CREATE", "snapshot.storage.k8s.io/volumesnapshotcontents:UPDATE", "snapshot.storage.k8s.io/volumesnapshotcontents:DELETE",
      "networking.k8s.io/networkpolicies:CREATE", "networking.k8s.io/networkpolicies:UPDATE", "networking.k8s.io/networkpolicies:DELETE",
    ])
    error_message = "It sees every write to the objects RBAC cannot narrow: persistent volumes, snapshot contents and NetworkPolicies (a patch arrives as an UPDATE)."
  }
  assert {
    condition     = alltrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : length(v.message) > 0 && v.reason == "Forbidden"])
    error_message = "Every rule says why it refused, as a 403 Forbidden (the binding reports it as unauthorized, not as a changed object)."
  }
  assert {
    condition     = anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "variables.before.spec[variables.ref].namespace == 'nexgile-runners'")])
    error_message = "A volume or snapshot content is changed only when bound to a claim or snapshot in the runners' namespace."
  }
  assert {
    condition     = anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "!(request.name in ['nexgile-runner', 'nexgile-egress-gateway'])")])
    error_message = "The module's own two NetworkPolicies are never written or deleted by platform-api."
  }
  assert {
    condition     = strcontains(one([for v in kubernetes_manifest.provider_policy.manifest.spec.variables : v.expression if v.name == "egressSpec"]), "'port': dyn(3128)")
    error_message = "A workspace's NetworkPolicy opens the gateway port and nothing else."
  }
  assert {
    condition     = kubernetes_manifest.provider_policy_binding.manifest.spec.policyName == "nexgile-runner-provider" && kubernetes_manifest.provider_policy_binding.manifest.spec.validationActions == ["Deny"] && !can(kubernetes_manifest.provider_policy_binding.manifest.spec.matchResources)
    error_message = "The binding denies what the policy refuses, everywhere in the cluster (persistent volumes and snapshot contents are cluster-scoped)."
  }
}

run "the_admission_policy_follows_the_namespace_and_the_gateway_port" {
  command = plan
  variables {
    namespace = "nexgile-runners-blue"
    egress    = { nat_egress_ips = ["192.0.2.10"], gateway_port = 8888 }
  }

  assert {
    condition     = anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "variables.before.spec[variables.ref].namespace == 'nexgile-runners-blue'")]) && anytrue([for v in kubernetes_manifest.provider_policy.manifest.spec.validations : strcontains(v.expression, "request.namespace == 'nexgile-runners-blue'")])
    error_message = "The policy names the module's namespace."
  }
  assert {
    condition     = strcontains(one([for v in kubernetes_manifest.provider_policy.manifest.spec.variables : v.expression if v.name == "egressSpec"]), "'port': dyn(8888)")
    error_message = "The policy names the module's gateway port."
  }
}

run "platform_api_reads_its_runtime_class_and_no_other" {
  command = plan

  assert {
    condition     = length(kubernetes_cluster_role_v1.runner_runtime_class.rule) == 1 && kubernetes_cluster_role_v1.runner_runtime_class.rule[0].api_groups == tolist(["node.k8s.io"]) && kubernetes_cluster_role_v1.runner_runtime_class.rule[0].resources == tolist(["runtimeclasses"]) && kubernetes_cluster_role_v1.runner_runtime_class.rule[0].verbs == tolist(["get"])
    error_message = "platform-api may only read a RuntimeClass, never list or change one."
  }
  assert {
    condition     = kubernetes_cluster_role_v1.runner_runtime_class.rule[0].resource_names == tolist(["isolated-sandbox"])
    error_message = "Only the runner pods' own RuntimeClass (runtime.runtime_class)."
  }
  assert {
    condition     = length(kubernetes_cluster_role_binding_v1.runner_runtime_class.subject) == 1 && kubernetes_cluster_role_binding_v1.runner_runtime_class.subject[0].name == "platform-api" && kubernetes_cluster_role_binding_v1.runner_runtime_class.subject[0].namespace == "nexgile-platform-api" && kubernetes_cluster_role_binding_v1.runner_runtime_class.role_ref[0].name == "nexgile-runner-runtime-class"
    error_message = "Only platform-api's service account reads it."
  }
}

run "each_runner_pod_gets_a_dns_name_from_the_headless_service" {
  command = plan

  assert {
    condition     = kubernetes_service_v1.runners.metadata[0].name == "nexgile-runners" && kubernetes_service_v1.runners.metadata[0].namespace == "nexgile-runners" && kubernetes_service_v1.runners.spec[0].cluster_ip == "None"
    error_message = "A headless Service named as RUNNER_K8S_SERVICE's default, in the runners' namespace."
  }
  assert {
    condition     = length(kubernetes_service_v1.runners.spec[0].selector) == 1 && kubernetes_service_v1.runners.spec[0].selector["app.kubernetes.io/name"] == "nexgile-runner" && kubernetes_service_v1.runners.spec[0].publish_not_ready_addresses
    error_message = "It selects the runner pods and names them as soon as they have an address."
  }
  assert {
    condition     = toset([for p in kubernetes_service_v1.runners.spec[0].port : "${p.name}:${p.port}>${p.target_port}"]) == toset(["rpc:9100>rpc", "health:9101>health"])
    error_message = "The runner's RPC and health ports, by the pod's port names."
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

run "without_user_namespaces_the_namespace_enforces_restricted_and_no_policy_is_made" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].labels == tomap({ "pod-security.kubernetes.io/enforce" = "restricted", "app.kubernetes.io/part-of" = "nexgile-cloud" })
    error_message = "With the cloud's microVM class (no pod user namespaces), the runners' namespace enforces restricted, and sets no other level."
  }
  assert {
    condition     = length(kubernetes_manifest.pod_security_policy) == 0 && length(kubernetes_manifest.pod_security_policy_binding) == 0
    error_message = "Without pod user namespaces there is no pod security admission policy."
  }
}

# This cloud refuses a runtime with pod user namespaces (its precondition, in
# the refusal runs). pod-security.tf's other path is planned here on its own:
# the namespace and what it depends on.
run "with_user_namespaces_the_namespace_enforces_baseline_and_a_policy_keeps_restricted" {
  command = plan
  variables {
    runtime   = { isolation = "sandboxed-runtime", runtime_class = "nexgile-runner", user_namespaces = true }
    namespace = "nexgile-runners-blue"
  }
  plan_options {
    target = [kubernetes_namespace_v1.runners]
  }

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].labels == tomap({ "pod-security.kubernetes.io/enforce" = "baseline", "pod-security.kubernetes.io/warn" = "restricted", "pod-security.kubernetes.io/audit" = "restricted", "app.kubernetes.io/part-of" = "nexgile-cloud" })
    error_message = "With pod user namespaces the namespace enforces baseline, and warns and audits against restricted."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy[0].manifest.kind == "ValidatingAdmissionPolicy" && kubernetes_manifest.pod_security_policy[0].manifest.metadata.name == "nexgile-runner-pod-security" && kubernetes_manifest.pod_security_policy[0].manifest.spec.failurePolicy == "Fail"
    error_message = "An admission policy that fails closed keeps the restricted rules."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy[0].manifest.spec.matchConstraints.namespaceSelector.matchLabels["kubernetes.io/metadata.name"] == "nexgile-runners-blue"
    error_message = "The policy judges the pods of the runners' namespace only."
  }
  assert {
    condition = toset(flatten([for r in kubernetes_manifest.pod_security_policy[0].manifest.spec.matchConstraints.resourceRules : [for res in r.resources : [for op in r.operations : "${res}:${op}"]]])) == toset([
      "pods:CREATE", "pods:UPDATE", "pods/ephemeralcontainers:CREATE", "pods/ephemeralcontainers:UPDATE",
    ])
    error_message = "It sees a pod's creation and an ephemeral container added to one."
  }
  assert {
    condition     = length(kubernetes_manifest.pod_security_policy[0].manifest.spec.validations) == 7 && alltrue([for v in kubernetes_manifest.pod_security_policy[0].manifest.spec.validations : startswith(v.message, "violates PodSecurity \"restricted\": ") && v.reason == "Forbidden"])
    error_message = "Each of the seven rules refuses as PodSecurity does (403, a message the binding reports as invalid)."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy_binding[0].manifest.spec.policyName == "nexgile-runner-pod-security" && kubernetes_manifest.pod_security_policy_binding[0].manifest.spec.validationActions == ["Deny"]
    error_message = "The binding denies what the policy refuses."
  }
}

# AWS's Nitro Sandbox gives bubblewrap no user namespace (#437): the runner
# starts with one privileged init container, and the namespace's admission
# policy admits that one alone.
run "with_guest_user_namespaces_the_namespace_enforces_privileged_and_a_policy_keeps_every_rule_but_for_the_guest_kernel" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false, guest_user_namespaces = true }
  }

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].labels == tomap({ "pod-security.kubernetes.io/enforce" = "privileged", "pod-security.kubernetes.io/warn" = "restricted", "pod-security.kubernetes.io/audit" = "restricted", "app.kubernetes.io/part-of" = "nexgile-cloud" })
    error_message = "With a guest kernel's init container the namespace enforces privileged, and warns and audits against restricted."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy[0].manifest.kind == "ValidatingAdmissionPolicy" && kubernetes_manifest.pod_security_policy[0].manifest.metadata.name == "nexgile-runner-pod-security" && kubernetes_manifest.pod_security_policy[0].manifest.spec.failurePolicy == "Fail"
    error_message = "An admission policy that fails closed keeps the rules the namespace's level no longer does."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy[0].manifest.spec.matchConstraints.namespaceSelector.matchLabels["kubernetes.io/metadata.name"] == "nexgile-runners"
    error_message = "The policy judges the pods of the runners' namespace only."
  }
  assert {
    condition = toset(flatten([for r in kubernetes_manifest.pod_security_policy[0].manifest.spec.matchConstraints.resourceRules : [for res in r.resources : [for op in r.operations : "${res}:${op}"]]])) == toset([
      "pods:CREATE", "pods:UPDATE", "pods/ephemeralcontainers:CREATE", "pods/ephemeralcontainers:UPDATE",
    ])
    error_message = "It sees a pod's creation and an ephemeral container added to one."
  }
  assert {
    condition     = length(kubernetes_manifest.pod_security_policy[0].manifest.spec.validations) == 15 && alltrue([for v in kubernetes_manifest.pod_security_policy[0].manifest.spec.validations : startswith(v.message, "violates PodSecurity \"restricted\": ") && v.reason == "Forbidden"])
    error_message = "Each of the fifteen rules (restricted, and baseline under it) refuses as PodSecurity does (403, a message the binding reports as invalid)."
  }
  assert {
    condition     = one([for v in kubernetes_manifest.pod_security_policy[0].manifest.spec.variables : v.expression if v.name == "guestClass"]) == "has(object.spec.runtimeClassName) && object.spec.runtimeClassName == 'isolated-sandbox'"
    error_message = "The privileged init container is admitted in the microVM class alone, where its privileges end at the pod's own guest kernel."
  }
  assert {
    condition     = strcontains(one([for v in kubernetes_manifest.pod_security_policy[0].manifest.spec.variables : v.expression if v.name == "guestKernel"]), "c.image == variables.runnerImage && c.image.startsWith('111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/cloud-runner@sha256:')")
    error_message = "The init container runs the pod's own runner image, from the runners' repository, by digest."
  }
  assert {
    condition     = kubernetes_manifest.pod_security_policy_binding[0].manifest.spec.policyName == "nexgile-runner-pod-security" && kubernetes_manifest.pod_security_policy_binding[0].manifest.spec.validationActions == ["Deny"]
    error_message = "The binding denies what the policy refuses."
  }
  assert {
    condition     = output.runner_settings.guest_user_namespaces && !output.runner_settings.user_namespaces
    error_message = "The runner's settings name the guest kernel's init container."
  }
}

run "guest_user_namespaces_in_a_class_they_were_not_tried_in_are_refused_on_aws" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "confidential-sandbox", user_namespaces = false, guest_user_namespaces = true }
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
    condition     = !output.runner_settings.user_namespaces && !output.runner_settings.guest_user_namespaces && output.runner_settings.runtime_class == "isolated-sandbox"
    error_message = "OPS-11's provider leaves out hostUsers on AWS's microVM runtime, and adds no init container unless asked."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
