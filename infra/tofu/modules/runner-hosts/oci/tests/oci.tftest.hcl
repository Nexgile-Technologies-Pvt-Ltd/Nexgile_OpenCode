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
    condition     = join(",", one(kubernetes_network_policy_v1.runners.spec).policy_types) == "Ingress,Egress" && length(one(kubernetes_network_policy_v1.runners.spec).egress) == 3 && length(one(kubernetes_network_policy_v1.runners.spec).ingress) == 1
    error_message = "Runners take traffic from platform-api alone, and reach the gateway, platform-api's internal listener and DNS alone."
  }
  assert {
    condition = toset(one(one(one(kubernetes_network_policy_v1.gateway.spec).egress[0].to).ip_block).except) == toset([
      "169.254.0.0/16", "10.20.0.0/20", "10.20.16.0/20", "10.20.96.0/22", "10.20.100.0/22", "10.96.0.0/16",
    ])
    error_message = "The gateway never reaches link-local and metadata, the private and runner subnets (where every pod has its address) or the cluster's services."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.runtime_class_name == "nexgile-runner" && output.volume_storage_class == "nexgile-runner-volumes" && output.host_pool_id != "" && output.runner_identity == ""
    error_message = "The outputs name the Kata class and the volumes' storage class; how hosts pull the image is still open (#570)."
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
