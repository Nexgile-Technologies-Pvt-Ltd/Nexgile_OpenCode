# Tests of the Oracle Cloud runner-hosts folder (OPS-17 step 2) on mocked oci,
# kubernetes and helm providers: no tenancy, no cluster.

mock_provider "oci" {
  mock_data "oci_containerengine_clusters" {
    defaults = {
      clusters = [{
        available_kubernetes_upgrades      = [], cluster_pod_network_options = [], compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging",
        defined_tags                       = {}, endpoint_config = [], endpoints = [], freeform_tags = {}, id = "ocid1.cluster.oc1.iad.cluster", image_policy_config = [],
        kms_key_id                         = "ocid1.key.oc1.iad.vaultaaaa.keybbbb", kubernetes_version = "v1.37.10", lifecycle_details = "", metadata = [], name = "nexgile-staging",
        open_id_connect_discovery_endpoint = "", open_id_connect_discovery_key = "", options = [], state = "ACTIVE", system_tags = {}, type = "ENHANCED_CLUSTER",
        vcn_id                             = "ocid1.vcn.oc1.iad.vcn",
      }]
    }
  }
  mock_data "oci_core_network_security_groups" {
    defaults = {
      network_security_groups = [{ compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", defined_tags = {}, display_name = "nexgile-staging-nodes", freeform_tags = {}, id = "ocid1.networksecuritygroup.oc1.iad.cluster", state = "AVAILABLE", time_created = "", vcn_id = "ocid1.vcn.oc1.iad.vcn" }]
    }
  }
  mock_data "oci_core_subnet" {
    defaults = {
      vcn_id = "ocid1.vcn.oc1.iad.vcn"
    }
  }
  mock_data "oci_identity_availability_domains" {
    defaults = {
      availability_domains = [
        { compartment_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", id = "ad1", name = "Uocm:US-ASHBURN-AD-1" },
        { compartment_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", id = "ad2", name = "Uocm:US-ASHBURN-AD-2" },
        { compartment_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", id = "ad3", name = "Uocm:US-ASHBURN-AD-3" },
      ]
    }
  }
  mock_data "oci_kms_vaults" {
    defaults = {
      # Every attribute of a vault summary, as the mock needs the whole object.
      vaults = [{
        id                     = "ocid1.vault.oc1.iad.vvvv", display_name = "nexgile-staging", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", vault_type = "VIRTUAL_PRIVATE", state = "ACTIVE",
        crypto_endpoint        = null, management_endpoint = null, defined_tags = {}, freeform_tags = {}, external_key_manager_metadata = [], external_key_manager_metadata_summary = [],
        is_primary             = true, is_vault_replicable = false, replica_details = [], restore_from_file = [], restore_from_object_store = [], restore_trigger = false,
        restored_from_vault_id = null, time_created = null, time_of_deletion = null,
      }]
    }
  }
  mock_data "oci_containerengine_node_pool_option" {
    defaults = {
      sources = [
        { image_id = "ocid1.image.oc1.iad.old", source_name = "Oracle-Linux-8.10-2026.10.01-0-OKE-1.37.10-900", source_type = "IMAGE" },
        { image_id = "ocid1.image.oc1.iad.new", source_name = "Oracle-Linux-8.10-2026.11.20-0-OKE-1.37.10-912", source_type = "IMAGE" },
        { image_id = "ocid1.image.oc1.iad.arm", source_name = "Oracle-Linux-8.10-aarch64-2026.11.25-0-OKE-1.37.10-913", source_type = "IMAGE" },
        { image_id = "ocid1.image.oc1.iad.gpu", source_name = "Oracle-Linux-8.10-Gen2-GPU-2026.11.25-0-OKE-1.37.10-914", source_type = "IMAGE" },
        { image_id = "ocid1.image.oc1.iad.other", source_name = "Oracle-Linux-8.10-2026.11.28-0-OKE-1.37.2-915", source_type = "IMAGE" },
      ]
    }
  }
}

mock_provider "kubernetes" {}

mock_provider "helm" {}

variables {
  env          = "staging"
  cluster_id   = "nexgile-staging"
  subnet_ids   = ["ocid1.subnet.oc1.iad.runner1", "ocid1.subnet.oc1.iad.runner2"]
  subnet_cidrs = ["10.20.96.0/22", "10.20.100.0/22"]
  host_size    = "128-vcpu-1024-gb"
  min_hosts    = 1
  max_hosts    = 4
  runtime = {
    isolation       = "microvm"
    user_namespaces = false
  }
  kms_key_id         = "ocid1.key.oc1.iad.vaultaaaa.keybbbb"
  image_repository   = "iad.ocir.io/axaxnpcrorw5/nexgile-staging/cloud-runner"
  ingress_identities = ["ocid1.dynamicgroup.oc1..aaaaaaaaplatform"]
  platform_internal = {
    address = "platform-api.nexgile-platform-api.svc.cluster.local"
    port    = 8081
  }
  egress = {
    nat_egress_ips = ["198.51.100.40"]
  }
  denied_cidrs       = ["10.20.0.0/20", "10.20.16.0/20"]
  internal_dns_zones = ["cluster.local"]
  oci                = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "runners_get_a_bare_metal_pool_of_their_own" {
  command = plan

  assert {
    condition     = oci_containerengine_node_pool.runners.cluster_id == "ocid1.cluster.oc1.iad.cluster" && oci_containerengine_node_pool.runners.kubernetes_version == "v1.37.10" && oci_containerengine_node_pool.runners.name == "runners"
    error_message = "The pool joins the environment's cluster, at its version."
  }
  assert {
    condition     = oci_containerengine_node_pool.runners.node_shape == "BM.Standard3.64" && one(oci_containerengine_node_pool.runners.node_source_details).image_id == "ocid1.image.oc1.iad.new"
    error_message = "128-vcpu-1024-gb is a BM.Standard3.64 (bare metal, /dev/kvm for Kata), on Oracle's newest x86 Oracle Linux image for the cluster's version."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.runners.initial_node_labels).key == "nexgile.com/host-pool" && one(oci_containerengine_node_pool.runners.initial_node_labels).value == "runners"
    error_message = "The hosts carry the contract's host-pool label."
  }
  assert {
    condition     = strcontains(base64decode(oci_containerengine_node_pool.runners.node_metadata["user_data"]), "bash /var/run/oke-init.sh --kubelet-extra-args \"--register-with-taints=nexgile.com/host-pool=runners:NoSchedule --pod-max-pids=4096\"") && oci_containerengine_node_pool.runners.node_metadata["areLegacyImdsEndpointsDisabled"] == "true"
    error_message = "The kubelet registers the contract's taint and the largest resource class's pids limit (Oracle's cloud-init example), and instance metadata answers only its v2 endpoints."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.runners.node_config_details).size == 1 && one(oci_containerengine_node_pool.runners.node_config_details).kms_key_id == var.kms_key_id && !one(oci_containerengine_node_pool.runners.node_config_details).is_pv_encryption_in_transit_enabled
    error_message = "The pool keeps min_hosts, boot volumes use the data key, and in-transit encryption is left to Oracle on bare metal."
  }
  assert {
    condition     = length(one(oci_containerengine_node_pool.runners.node_config_details).placement_configs) == 3 && toset([for p in one(oci_containerengine_node_pool.runners.node_config_details).placement_configs : p.subnet_id]) == toset(var.subnet_ids)
    error_message = "Hosts may start in every availability domain, in the runner subnets."
  }
  assert {
    condition     = one(one(oci_containerengine_node_pool.runners.node_config_details).node_pool_pod_network_option_details).cni_type == "OCI_VCN_IP_NATIVE" && join(",", one(one(oci_containerengine_node_pool.runners.node_config_details).node_pool_pod_network_option_details).pod_subnet_ids) == var.subnet_ids[0]
    error_message = "Pods take addresses in the runner subnets."
  }
}

run "kata_deploy_is_pinned_and_stays_on_the_pool" {
  command = plan

  assert {
    condition     = helm_release.kata.repository == "oci://ghcr.io/kata-containers/kata-deploy-charts" && helm_release.kata.chart == "kata-deploy" && helm_release.kata.version == "4.4.0" && helm_release.kata.namespace == "kube-system"
    error_message = "kata-deploy's chart, at 4.4.0."
  }
  assert {
    condition     = yamldecode(helm_release.kata.values[0]).image.reference == "quay.io/kata-containers/kata-deploy@sha256:f72fe199568540ced0bab9f593ba6a758afe0b46c4bb523938881df01d5fb873" && strcontains(yamldecode(helm_release.kata.values[0]).kubectlImage.reference, "@sha256:")
    error_message = "Both images the chart runs are pinned by digest."
  }
  assert {
    condition     = yamldecode(helm_release.kata.values[0]).deploymentMode == "daemonset" && yamldecode(helm_release.kata.values[0]).nodeSelector["nexgile.com/host-pool"] == "runners" && yamldecode(helm_release.kata.values[0]).tolerations[0].key == "nexgile.com/host-pool"
    error_message = "A DaemonSet on the pool's hosts only (a host added later gets Kata too), tolerating their taint."
  }
  assert {
    condition     = yamldecode(helm_release.kata.values[0]).shims.disableAll && yamldecode(helm_release.kata.values[0]).shims["qemu-runtime-rs"].enabled && !yamldecode(helm_release.kata.values[0]).runtimeClasses.enabled
    error_message = "One shim, and the module makes the RuntimeClass."
  }
  assert {
    condition = (
      kubernetes_manifest.runtime_class.manifest.metadata.name == "nexgile-runner" && kubernetes_manifest.runtime_class.manifest.handler == "kata-qemu-runtime-rs" &&
      kubernetes_manifest.runtime_class.manifest.scheduling.nodeSelector["katacontainers.io/kata-runtime"] == "true" && kubernetes_manifest.runtime_class.manifest.scheduling.nodeSelector["nexgile.com/host-pool"] == "runners" &&
      kubernetes_manifest.runtime_class.manifest.overhead.podFixed.memory == "320Mi"
    )
    error_message = "Runner pods name the contract's class, which runs kata-deploy's handler on the pool's hosts once Kata is installed there, with the shim's overhead."
  }
}

run "security_groups_follow_oracles_flows" {
  command = plan

  assert {
    condition     = oci_core_network_security_group.runners["hosts"].display_name == "nexgile-staging-runner-hosts" && oci_core_network_security_group.runners["pods"].vcn_id == "ocid1.vcn.oc1.iad.vcn"
    error_message = "The pool's own groups for its hosts and pods, in the cluster's network."
  }
  assert {
    condition     = data.oci_core_network_security_groups.cluster["api"].display_name == "nexgile-staging-api" && data.oci_core_network_security_groups.cluster["pods"].display_name == "nexgile-staging-pods"
    error_message = "The cluster's groups are cluster/oci's."
  }
  assert {
    condition     = one(oci_core_network_security_group_security_rule.runners["hosts-api-6443-out"].tcp_options).destination_port_range[0].min == 6443 && oci_core_network_security_group_security_rule.runners["hosts-api-6443-in"].direction == "INGRESS" && oci_core_network_security_group_security_rule.runners["api-hosts-10250-out"].direction == "EGRESS"
    error_message = "The hosts reach the API server on 6443 and 12250, and the API server their kubelets on 10250."
  }
  assert {
    condition     = alltrue([for k, r in oci_core_network_security_group_security_rule.runners : r.destination == "0.0.0.0/0" ? contains([443, 80], one(r.tcp_options).destination_port_range[0].min) || r.protocol == "1" : true]) && toset([for k, r in oci_core_network_security_group_security_rule.runners : k if r.destination == "0.0.0.0/0" && r.protocol == "6"]) == toset(["hosts-internet-out", "rpods-http-out", "rpods-https-out"])
    error_message = "Out of the network: the hosts on 443 and the pods on 80 and 443 only (and ICMP for path MTU)."
  }
  assert {
    condition     = !anytrue([for r in oci_core_network_security_group_security_rule.runners : r.direction == "INGRESS" && r.source == "0.0.0.0/0" && r.protocol != "1"])
    error_message = "Nothing outside the network reaches a host or pod, except path MTU messages."
  }
}

run "workspace_volumes_are_encrypted_block_volumes_that_outlive_their_pod" {
  command = plan

  assert {
    condition     = kubernetes_storage_class_v1.volumes.storage_provisioner == "blockvolume.csi.oraclecloud.com" && kubernetes_storage_class_v1.volumes.parameters["kms-key-id"] == var.kms_key_id && kubernetes_storage_class_v1.volumes.parameters["attachment-type"] == "iscsi"
    error_message = "Volumes are Block Volumes with the data key, attached by iSCSI (bare metal's only kind)."
  }
  assert {
    condition     = kubernetes_storage_class_v1.volumes.reclaim_policy == "Retain" && kubernetes_storage_class_v1.volumes.volume_binding_mode == "WaitForFirstConsumer" && kubernetes_storage_class_v1.volumes.allow_volume_expansion
    error_message = "A volume outlives its pod until the provider deletes it, is made in the pod's availability domain, and can grow."
  }
  assert {
    condition     = kubernetes_manifest.snapshot_class.manifest.driver == "blockvolume.csi.oraclecloud.com" && kubernetes_manifest.snapshot_class.manifest.deletionPolicy == "Retain"
    error_message = "Snapshots use the same driver and outlive their VolumeSnapshot object (OPS-06)."
  }
}

run "network_policies_keep_runners_to_the_gateway_and_platform_api" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.runners.metadata[0].name == "nexgile-runners" && kubernetes_namespace_v1.runners.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "The runners' namespace enforces the restricted Pod Security Standard."
  }
  assert {
    condition     = join(",", one(kubernetes_network_policy_v1.runners.spec).policy_types) == "Ingress,Egress" && length(one(kubernetes_network_policy_v1.runners.spec).egress) == 2 && alltrue([for e in one(kubernetes_network_policy_v1.runners.spec).egress : alltrue([for p in e.ports : p.port != "53"])]) && length(one(kubernetes_network_policy_v1.runners.spec).ingress) == 1
    error_message = "Runners take traffic from platform-api alone, and reach the gateway and platform-api's internal listener alone: no DNS, since runner pods have no resolver."
  }
  assert {
    condition = toset(one(one(one(kubernetes_network_policy_v1.gateway.spec).egress[0].to).ip_block).except) == toset([
      "169.254.0.0/16", "10.20.0.0/20", "10.20.16.0/20", "10.20.96.0/22", "10.20.100.0/22", "10.96.0.0/16",
    ])
    error_message = "The gateway never reaches link-local and metadata, the private and runner subnets (where every pod has its address) or the cluster's services."
  }
  assert {
    condition     = length(one(kubernetes_network_policy_v1.gateway.spec).ingress) == 0 && contains(one(kubernetes_network_policy_v1.gateway.spec).policy_types, "Ingress")
    error_message = "The module lets no pod into a gateway: NetworkPolicies add up, so a rule here would let every runner into every workspace's gateway. platform-api's binding adds one policy per workspace for its own runners."
  }
  assert {
    condition     = contains(one(kubernetes_network_policy_v1.gateway.spec).policy_types, "Egress") && length(one(kubernetes_network_policy_v1.gateway.spec).egress) == 2
    error_message = "The gateway's way out: the internet on 80 and 443 outside the denied ranges, and DNS."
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
    egress    = { nat_egress_ips = ["198.51.100.40"], gateway_port = 8888 }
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
    condition     = kubernetes_cluster_role_v1.runner_runtime_class.rule[0].resource_names == tolist(["nexgile-runner"]) && kubernetes_manifest.runtime_class.manifest.metadata.name == "nexgile-runner"
    error_message = "Only the runner pods' own RuntimeClass, the one this module makes (runtime.runtime_class)."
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

run "the_hosts_pull_as_a_group_that_only_reads_the_repositories" {
  command = apply

  assert {
    condition     = oci_identity_group.image_pull.name == "nexgile-staging-image-pull" && oci_identity_group.image_pull.compartment_id == var.oci.tenancy_id
    error_message = "One group for the dedicated pull user, in the tenancy (where OCI keeps groups)."
  }
  assert {
    condition = (
      oci_identity_policy.image_pull.compartment_id == var.oci.compartment_id &&
      length(oci_identity_policy.image_pull.statements) == 1 &&
      oci_identity_policy.image_pull.statements[0] == "Allow group id ${oci_identity_group.image_pull.id} to read repos in compartment id ${var.oci.compartment_id}"
    )
    error_message = "The group's only right: read the repositories in the environment's compartment (list and pull; no push, no delete, nothing else)."
  }
  assert {
    condition = (
      oci_vault_secret.image_pull.secret_name == "nexgile-staging-OKE_IMAGE_PULL_TOKEN" && oci_vault_secret.image_pull.vault_id == "ocid1.vault.oc1.iad.vvvv" &&
      oci_vault_secret.image_pull.key_id == var.kms_key_id && oci_vault_secret.image_pull.compartment_id == var.oci.compartment_id
    )
    error_message = "The token's Vault entry is in the environment's vault, encrypted with the data key."
  }
  assert {
    condition     = one(oci_vault_secret.image_pull.secret_content).content == base64encode("unset") && one(oci_vault_secret.image_pull.secret_content).stage == "CURRENT"
    error_message = "OpenTofu makes the entry with the placeholder only: a person sets the token, which never reaches state."
  }
}

run "runner_pods_get_the_pull_secret_and_still_no_token" {
  command = plan

  assert {
    condition = (
      kubernetes_default_service_account_v1.runners.metadata[0].namespace == "nexgile-runners" &&
      [for p in kubernetes_default_service_account_v1.runners.image_pull_secret : p.name] == ["nexgile-image-pull"] &&
      kubernetes_default_service_account_v1.runners.automount_service_account_token == false
    )
    error_message = "The runners' namespace's default service account, which runner and gateway pods run as, names the pull secret and mounts no token."
  }
}

run "platform_api_cannot_touch_or_read_the_pull_secret" {
  command = plan

  assert {
    condition = (
      kubernetes_manifest.image_pull_policy.manifest.kind == "ValidatingAdmissionPolicy" && kubernetes_manifest.image_pull_policy.manifest.spec.failurePolicy == "Fail" &&
      kubernetes_manifest.image_pull_policy.manifest.spec.matchConditions[0].expression == "request.userInfo.username == 'system:serviceaccount:nexgile-platform-api:platform-api'" &&
      kubernetes_manifest.image_pull_policy.manifest.spec.matchConstraints.namespaceSelector.matchLabels["kubernetes.io/metadata.name"] == "nexgile-runners"
    )
    error_message = "The policy judges platform-api's writes in the runners' namespace, and fails closed."
  }
  assert {
    condition = (
      length(kubernetes_manifest.image_pull_policy.manifest.spec.validations) == 3 &&
      alltrue([for v in kubernetes_manifest.image_pull_policy.manifest.spec.validations : v.reason == "Forbidden" && strcontains(v.message, "nexgile-image-pull")]) &&
      strcontains(kubernetes_manifest.image_pull_policy.manifest.spec.validations[0].expression, "request.name != 'nexgile-image-pull'")
    )
    error_message = "No write or delete of the pull secret, no pod mounting it or reading it into its environment: each a 403 that names it."
  }
  assert {
    condition     = kubernetes_manifest.image_pull_policy_binding.manifest.spec.policyName == "nexgile-image-pull-secret" && kubernetes_manifest.image_pull_policy_binding.manifest.spec.validationActions == ["Deny"]
    error_message = "The binding denies what the policy refuses."
  }
}

run "calico_is_oracles_edited_manifest_from_the_environments_registry" {
  command = plan

  assert {
    condition     = length(kubernetes_manifest.calico) == 41 && length([for k, m in kubernetes_manifest.calico : k if m.manifest.kind == "CustomResourceDefinition"]) == 23
    error_message = "Every document of Calico 3.33.0's policy-only manifest is applied: 41, of them 23 CRDs."
  }
  assert {
    condition     = alltrue([for k, m in kubernetes_manifest.calico : !contains(keys(m.manifest), "status")])
    error_message = "No document carries a status (kubernetes_manifest refuses one)."
  }
  assert {
    condition = (
      kubernetes_manifest.calico["DaemonSet/kube-system/calico-node"].manifest.spec.template.spec.containers[0].image == "iad.ocir.io/axaxnpcrorw5/nexgile-staging/calico-node@sha256:565d8db3200e443955557f8f28ff44ab8a4a456754bc74a19c4f2f3444af9b1c" &&
      kubernetes_manifest.calico["Deployment/kube-system/calico-kube-controllers"].manifest.spec.template.spec.containers[0].image == "iad.ocir.io/axaxnpcrorw5/nexgile-staging/calico-calico@sha256:4ebc20730127bc9e8bf1db5f5a2d8b58cf37fe0e891b3c7b5471992221d213e5" &&
      kubernetes_manifest.calico["Deployment/kube-system/calico-typha"].manifest.spec.template.spec.containers[0].image == "iad.ocir.io/axaxnpcrorw5/nexgile-staging/calico-calico@sha256:4ebc20730127bc9e8bf1db5f5a2d8b58cf37fe0e891b3c7b5471992221d213e5"
    )
    error_message = "Calico's images come from the environment's registry, beside the runner image, by quay.io's v3.33.0 digests."
  }
  assert {
    condition = alltrue([for k, m in kubernetes_manifest.calico :
      alltrue([for c in concat(try(m.manifest.spec.template.spec.containers, []), try(m.manifest.spec.template.spec.initContainers, [])) :
    startswith(c.image, "iad.ocir.io/axaxnpcrorw5/nexgile-staging/calico-") && strcontains(c.image, "@sha256:")])])
    error_message = "No image from anywhere else, and none by tag."
  }
  assert {
    condition = (
      !contains(keys(kubernetes_manifest.calico["DaemonSet/kube-system/calico-node"].manifest.spec.template.spec), "initContainers") &&
      !contains(keys(kubernetes_manifest.calico["DaemonSet/kube-system/calico-node"].manifest.spec.template.spec.containers[0]), "envFrom") &&
      !contains([for e in kubernetes_manifest.calico["DaemonSet/kube-system/calico-node"].manifest.spec.template.spec.containers[0].env : e.name], "FELIX_TYPHAK8SSERVICENAME") &&
      length(setintersection(
        toset([for v in kubernetes_manifest.calico["DaemonSet/kube-system/calico-node"].manifest.spec.template.spec.volumes : v.name]),
        toset(["cni-bin-dir", "cni-net-dir", "cni-log-dir", "cni-plugins-stage"]),
      )) == 0 &&
      length(setintersection(
        toset([for v in kubernetes_manifest.calico["DaemonSet/kube-system/calico-node"].manifest.spec.template.spec.containers[0].volumeMounts : v.name]),
        toset(["cni-net-dir", "cni-log-dir"]),
      )) == 0
    )
    error_message = "Oracle's removals: no init containers, no Typha service name, no envFrom, and no CNI volumes or mounts."
  }
  assert {
    condition = {
      for e in kubernetes_manifest.calico["DaemonSet/kube-system/calico-node"].manifest.spec.template.spec.containers[0].env : e.name => e.value
      if contains(["FELIX_INTERFACEPREFIX", "NO_DEFAULT_POOLS", "FELIX_CHAININSERTMODE", "FELIX_IPTABLESMANGLEALLOWACTION", "FELIX_IPTABLESBACKEND", "CALICO_NETWORKING_BACKEND", "CALICO_MANAGE_CNI"], e.name)
      } == {
      FELIX_INTERFACEPREFIX     = "oci", NO_DEFAULT_POOLS = "true", FELIX_CHAININSERTMODE = "Append", FELIX_IPTABLESMANGLEALLOWACTION = "Return", FELIX_IPTABLESBACKEND = "NFT",
      CALICO_NETWORKING_BACKEND = "none", CALICO_MANAGE_CNI = "false",
    }
    error_message = "Oracle's additions for OKE's pod interfaces on Oracle Linux 8, and Calico still networks nothing (policy only)."
  }
  assert {
    condition = alltrue([for k in ["ServiceAccount/kube-system/calico-node", "ServiceAccount/kube-system/calico-kube-controllers", "ServiceAccount/kube-system/calico-cni-plugin"] :
    kubernetes_manifest.calico[k].manifest.imagePullSecrets == [{ name = "nexgile-image-pull" }]])
    error_message = "Calico's service accounts pull with the environment's pull secret, in kube-system."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.runtime_class_name == "nexgile-runner" && output.volume_storage_class == "nexgile-runner-volumes" && output.host_pool_id != "" && output.runner_identity == oci_identity_group.image_pull.id && output.runner_identity != ""
    error_message = "The outputs name the Kata class, the volumes' storage class and, as the runners' identity, the group of the user the hosts pull with (#570)."
  }
  assert {
    condition     = join(",", output.egress_ips) == "198.51.100.40" && !output.runner_settings.user_namespaces
    error_message = "The contract's outputs carry the runtime as Oracle Cloud runs it."
  }
}

run "a_conformance_run_names_its_groups_and_says_conformance" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = oci_core_network_security_group.runners["hosts"].display_name == "nexgile-confab12cd-runner-hosts" && oci_containerengine_node_pool.runners.freeform_tags["nexgile_env"] == "conformance"
    error_message = "A conformance run's names carry the run, and its pool says conformance."
  }
  assert {
    condition = (
      oci_identity_group.image_pull.name == "nexgile-confab12cd-image-pull" && oci_identity_policy.image_pull.name == "nexgile-confab12cd-image-pull" &&
      oci_vault_secret.image_pull.secret_name == "nexgile-confab12cd-OKE_IMAGE_PULL_TOKEN" && oci_identity_group.image_pull.freeform_tags["nexgile_env"] == "conformance"
    )
    error_message = "A conformance run's pull group, policy and Vault entry carry the run, and say conformance."
  }
}

run "the_largest_shape_is_accepted" {
  command = plan
  variables {
    host_size = "384-vcpu-2304-gb"
  }

  assert {
    condition     = oci_containerengine_node_pool.runners.node_shape == "BM.Standard.E5.192"
    error_message = "384-vcpu-2304-gb is a BM.Standard.E5.192."
  }
}

run "a_virtual_machine_size_is_refused" {
  command = plan
  variables {
    host_size = "8-vcpu-32-gb"
  }
  expect_failures = [oci_containerengine_node_pool.runners]
}

# The privileged init container of runtime.guest_user_namespaces was tried in
# AWS's Nitro Sandbox alone (#437).
run "guest_user_namespaces_are_refused_on_this_cloud" {
  command = plan
  variables {
    runtime = { isolation = "microvm", user_namespaces = false, guest_user_namespaces = true }
  }
  expect_failures = [oci_containerengine_node_pool.runners]
}

run "a_sandboxed_runtime_is_refused" {
  command = plan
  variables {
    runtime = { isolation = "sandboxed-runtime", runtime_class = "gvisor", user_namespaces = true }
  }
  expect_failures = [oci_containerengine_node_pool.runners]
}

run "an_image_outside_oracle_s_registry_is_refused" {
  command = plan
  variables {
    image_repository = "ghcr.io/nexgile/cloud-runner"
  }
  expect_failures = [oci_containerengine_node_pool.runners]
}

run "a_runner_subnet_of_another_network_is_refused" {
  command = plan
  override_data {
    target = data.oci_core_subnet.runner[1]
    values = { vcn_id = "ocid1.vcn.oc1.iad.other" }
  }
  expect_failures = [oci_containerengine_node_pool.runners]
}

run "no_oci_settings_is_refused" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [data.oci_containerengine_clusters.this]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
