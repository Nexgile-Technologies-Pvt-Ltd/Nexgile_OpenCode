# Tests of the Oracle Cloud cluster folder (OPS-02 M2) on a mocked provider.

mock_provider "oci" {
  mock_data "oci_containerengine_cluster_option" {
    defaults = {
      # 1.37.10 is newer than 1.37.2, which a sort by text would not see.
      kubernetes_versions = ["v1.36.4", "v1.37.0", "v1.37.2", "v1.37.10", "v1.38.1"]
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
        { image_id = "ocid1.image.oc1.iad.plain", source_name = "Oracle-Linux-8.10-2026.11.30-0", source_type = "IMAGE" },
      ]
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
  mock_data "oci_core_services" {
    defaults = {
      services = [{ cidr_block = "all-iad-services-in-oracle-services-network", description = "All services", id = "ocid1.service.oc1.iad.all", name = "All IAD Services In Oracle Services Network" }]
    }
  }
  mock_data "oci_core_subnet" {
    defaults = {
      vcn_id     = "ocid1.vcn.oc1.iad.vcn"
      cidr_block = "10.20.0.0/20"
    }
  }
  mock_resource "oci_containerengine_cluster" {
    defaults = {
      id = "ocid1.cluster.oc1.iad.cluster"
      endpoints = [{
        ipv6endpoint          = "", kubernetes = "", public_endpoint = "",
        private_endpoint      = "10.20.0.5:6443",
        vcn_hostname_endpoint = "cabcdefgh.private1.nxstaging.oraclevcn.com:6443",
      }]
    }
  }
  mock_data "oci_containerengine_cluster_kube_config" {
    defaults = {
      content = <<-EOT
        apiVersion: v1
        kind: Config
        clusters:
        - name: cluster-cabcdefgh
          cluster:
            server: https://10.20.0.5:6443
            certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t
        users: []
        contexts: []
      EOT
    }
  }
}

variables {
  env                 = "staging"
  kubernetes_version  = "1.37"
  subnet_ids          = ["ocid1.subnet.oc1.iad.private1", "ocid1.subnet.oc1.iad.private2"]
  kms_key_id          = "ocid1.key.oc1.iad.vaultaaaa.keybbbb"
  admin_identities    = ["ocid1.group.oc1..aaaaaaaaengineers", "ocid1.dynamicgroup.oc1..aaaaaaaabreakglass"]
  deployer_identities = ["ocid1.dynamicgroup.oc1..aaaaaaaadeploy"]
  oci                 = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [data.oci_containerengine_cluster_option.all]
}

run "an_enhanced_cluster_on_the_newest_patch_of_the_version" {
  command = plan
  assert {
    condition     = oci_containerengine_cluster.this.name == "nexgile-staging" && oci_containerengine_cluster.this.type == "ENHANCED_CLUSTER" && oci_containerengine_cluster.this.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && oci_containerengine_cluster.this.vcn_id == "ocid1.vcn.oc1.iad.vcn"
    error_message = "An enhanced cluster, named by the contract, in the environment's compartment and network."
  }
  assert {
    condition     = oci_containerengine_cluster.this.kubernetes_version == "v1.37.10" && oci_containerengine_node_pool.system.kubernetes_version == "v1.37.10"
    error_message = "The cluster and its nodes run the newest patch of 1.37 that OKE lists (1.37.10, not 1.37.2)."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.system.node_source_details).image_id == "ocid1.image.oc1.iad.new" && one(oci_containerengine_node_pool.system.node_source_details).source_type == "IMAGE"
    error_message = "The nodes run the newest Oracle Linux image for 1.37.10: not an older one, an Arm or GPU one, another version's or a plain one."
  }
  assert {
    condition     = one(oci_containerengine_cluster.this.cluster_pod_network_options).cni_type == "OCI_VCN_IP_NATIVE" && one(one(oci_containerengine_cluster.this.options).kubernetes_network_config).services_cidr == "10.96.0.0/16"
    error_message = "VCN-native pod networking, services on OKE's default range."
  }
  assert {
    condition     = oci_containerengine_cluster.this.freeform_tags["nexgile_env"] == "staging" && oci_containerengine_cluster.this.freeform_tags["nexgile_service"] == "cluster" && one(one(oci_containerengine_cluster.this.options).persistent_volume_config).freeform_tags["nexgile_owner"] == "platform" && one(one(oci_containerengine_cluster.this.options).service_lb_config).freeform_tags["nexgile_cost-center"] == "cloud"
    error_message = "The cluster, and the volumes and load balancers Kubernetes creates, carry the tags."
  }
}

run "the_api_has_only_a_private_endpoint" {
  command = plan
  assert {
    condition     = one(oci_containerengine_cluster.this.endpoint_config).subnet_id == "ocid1.subnet.oc1.iad.private1" && one(oci_containerengine_cluster.this.endpoint_config).is_public_ip_enabled == false
    error_message = "The API endpoint is in the first private subnet, with no public address."
  }
  assert {
    condition     = length(one(oci_containerengine_cluster.this.endpoint_config).nsg_ids) == 1
    error_message = "The endpoint is in the API's security group alone."
  }
}

run "an_engineer_address_is_refused" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.7/32"]
  }
  expect_failures = [oci_containerengine_cluster.this]
}

run "secrets_and_boot_volumes_are_encrypted_with_the_data_key" {
  command = plan
  assert {
    condition     = oci_containerengine_cluster.this.kms_key_id == var.kms_key_id
    error_message = "Kubernetes Secrets are encrypted with the data key."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.system.node_config_details).kms_key_id == var.kms_key_id && one(oci_containerengine_node_pool.system.node_config_details).is_pv_encryption_in_transit_enabled == true
    error_message = "The nodes' boot volumes are encrypted with the data key, and in transit."
  }
  assert {
    condition = toset(oci_identity_policy.keys.statements) == toset([
      "Allow any-user to use keys in compartment id ocid1.compartment.oc1..aaaaaaaastaging where ALL {request.principal.type = 'cluster', target.key.id = 'ocid1.key.oc1.iad.vaultaaaa.keybbbb'}",
      "Allow service blockstorage to use keys in compartment id ocid1.compartment.oc1..aaaaaaaastaging where target.key.id = 'ocid1.key.oc1.iad.vaultaaaa.keybbbb'",
      "Allow any-user to use key-delegates in compartment id ocid1.compartment.oc1..aaaaaaaastaging where ALL {request.principal.type = 'nodepool', target.key.id = 'ocid1.key.oc1.iad.vaultaaaa.keybbbb'}",
    ])
    error_message = "Oracle's three statements, each limited to the data key, and nothing else."
  }
}

run "one_system_pool_spread_over_the_availability_domains" {
  command = plan
  assert {
    condition     = oci_containerengine_node_pool.system.name == "system" && oci_containerengine_node_pool.system.node_shape == "VM.Standard.E5.Flex" && one(oci_containerengine_node_pool.system.node_shape_config).ocpus == 2 && one(oci_containerengine_node_pool.system.node_shape_config).memory_in_gbs == 16
    error_message = "The system pool: E5 Flex, 2 OCPUs and 16 GB."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.system.node_config_details).size == 1
    error_message = "Staging keeps one system node."
  }
  assert {
    condition = (
      toset([for p in one(oci_containerengine_node_pool.system.node_config_details).placement_configs : "${p.availability_domain} ${p.subnet_id}"]) ==
      toset(["Uocm:US-ASHBURN-AD-1 ocid1.subnet.oc1.iad.private1", "Uocm:US-ASHBURN-AD-2 ocid1.subnet.oc1.iad.private2", "Uocm:US-ASHBURN-AD-3 ocid1.subnet.oc1.iad.private1"])
    )
    error_message = "Nodes may start in every availability domain, in the private subnets."
  }
  assert {
    condition     = one(one(oci_containerengine_node_pool.system.node_config_details).node_pool_pod_network_option_details).cni_type == "OCI_VCN_IP_NATIVE" && toset(one(one(oci_containerengine_node_pool.system.node_config_details).node_pool_pod_network_option_details).pod_subnet_ids) == toset(["ocid1.subnet.oc1.iad.private1"]) && one(one(oci_containerengine_node_pool.system.node_config_details).node_pool_pod_network_option_details).max_pods_per_node == 31
    error_message = "Pods take addresses in the first private subnet, 31 per node (an E5 Flex node with 2 OCPUs has two network interfaces)."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.system.initial_node_labels).key == "nexgile.com/host-pool" && one(oci_containerengine_node_pool.system.initial_node_labels).value == "system"
    error_message = "System nodes are labelled as the system pool."
  }
  assert {
    condition     = oci_containerengine_node_pool.system.node_metadata["areLegacyImdsEndpointsDisabled"] == "true"
    error_message = "Instance metadata answers only on its v2 endpoints."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.system.node_pool_cycling_details).is_node_cycling_enabled && one(oci_containerengine_node_pool.system.node_pool_cycling_details).maximum_surge == "1" && one(oci_containerengine_node_pool.system.node_pool_cycling_details).maximum_unavailable == "0"
    error_message = "Upgrades replace one node at a time, a new one first."
  }
}

run "production_keeps_two_system_nodes" {
  command = plan
  variables {
    env = "production"
  }
  assert {
    condition     = one(oci_containerengine_node_pool.system.node_config_details).size == 2 && oci_containerengine_cluster.this.name == "nexgile-production"
    error_message = "Production keeps two system nodes."
  }
}

run "the_security_groups_open_only_oracle_s_paths" {
  command = apply
  override_resource {
    target = oci_core_network_security_group.this["api"]
    values = { id = "ocid1.networksecuritygroup.oc1.iad.api" }
  }
  override_resource {
    target = oci_core_network_security_group.this["nodes"]
    values = { id = "ocid1.networksecuritygroup.oc1.iad.nodes" }
  }
  override_resource {
    target = oci_core_network_security_group.this["pods"]
    values = { id = "ocid1.networksecuritygroup.oc1.iad.pods" }
  }

  assert {
    condition     = length(oci_core_network_security_group_security_rule.cluster) == 27 && alltrue([for g in oci_core_network_security_group.this : g.vcn_id == "ocid1.vcn.oc1.iad.vcn"])
    error_message = "27 rules, on three groups in the environment's network."
  }
  # Each rule as "<group> <direction> <peer> <protocol>[:<port>]", with the
  # groups' ids and Oracle's services' label shortened.
  assert {
    condition = sort([for r in oci_core_network_security_group_security_rule.cluster : replace(replace(join(" ", [
      r.network_security_group_id, r.direction, r.direction == "INGRESS" ? r.source : r.destination,
      "${r.protocol}${length(r.tcp_options) > 0 ? ":${one(one(r.tcp_options).destination_port_range).min}" : ""}${length(r.icmp_options) > 0 ? ":${one(r.icmp_options).type}/${one(r.icmp_options).code}" : ""}",
      ]), "ocid1.networksecuritygroup.oc1.iad.", ""), "all-iad-services-in-oracle-services-network", "osn")]) == sort([
      "api EGRESS nodes 6:10250", "api EGRESS nodes 1:3/4", "api EGRESS pods all", "api EGRESS osn 6", "api EGRESS osn 1:3/4",
      "api INGRESS nodes 6:6443", "api INGRESS nodes 6:12250", "api INGRESS nodes 1:3/4", "api INGRESS pods 6:6443", "api INGRESS pods 6:12250",
      "nodes EGRESS api 6:6443", "nodes EGRESS api 6:12250", "nodes EGRESS api 1:3/4", "nodes EGRESS pods all", "nodes EGRESS osn 6", "nodes EGRESS 0.0.0.0/0 1:3/4",
      "nodes INGRESS api 6:10250", "nodes INGRESS api 1:3/4", "nodes INGRESS 0.0.0.0/0 1:3/4",
      "pods EGRESS api 6:6443", "pods EGRESS api 6:12250", "pods EGRESS pods all", "pods EGRESS osn 6", "pods EGRESS 0.0.0.0/0 1:3/4",
      "pods INGRESS api all", "pods INGRESS nodes all", "pods INGRESS pods all",
    ])
    error_message = "The groups open exactly Oracle's paths for VCN-native pods: nothing to the internet but path MTU discovery, and no SSH."
  }
  assert {
    condition = alltrue([for r in oci_core_network_security_group_security_rule.cluster : (
      (r.direction == "INGRESS" ? r.source_type : r.destination_type) == (
        startswith(r.direction == "INGRESS" ? r.source : r.destination, "ocid1.networksecuritygroup.") ? "NETWORK_SECURITY_GROUP" :
        (r.direction == "INGRESS" ? r.source : r.destination) == "0.0.0.0/0" ? "CIDR_BLOCK" : "SERVICE_CIDR_BLOCK"
      ) && r.stateless != true
    )])
    error_message = "Each peer has its own kind (a group, Oracle's services, or an address range), and every rule is stateful."
  }
  assert {
    condition     = toset(one(oci_containerengine_cluster.this.endpoint_config).nsg_ids) == toset(["ocid1.networksecuritygroup.oc1.iad.api"]) && toset(one(oci_containerengine_node_pool.system.node_config_details).nsg_ids) == toset(["ocid1.networksecuritygroup.oc1.iad.nodes"]) && toset(one(one(oci_containerengine_node_pool.system.node_config_details).node_pool_pod_network_option_details).pod_nsg_ids) == toset(["ocid1.networksecuritygroup.oc1.iad.pods"])
    error_message = "The API endpoint, the nodes and the pods are each in their own group."
  }
}

run "admin_groups_manage_the_clusters_and_the_deploy_identity_only_uses_them" {
  command = plan
  assert {
    condition = toset(oci_identity_policy.access.statements) == toset([
      "Allow group id ocid1.group.oc1..aaaaaaaaengineers to manage cluster-family in compartment id ocid1.compartment.oc1..aaaaaaaastaging",
      "Allow group id ocid1.group.oc1..aaaaaaaaengineers to read keys in compartment id ocid1.compartment.oc1..aaaaaaaastaging where target.key.id = 'ocid1.key.oc1.iad.vaultaaaa.keybbbb'",
      "Allow dynamic-group id ocid1.dynamicgroup.oc1..aaaaaaaabreakglass to manage cluster-family in compartment id ocid1.compartment.oc1..aaaaaaaastaging",
      "Allow dynamic-group id ocid1.dynamicgroup.oc1..aaaaaaaabreakglass to read keys in compartment id ocid1.compartment.oc1..aaaaaaaastaging where target.key.id = 'ocid1.key.oc1.iad.vaultaaaa.keybbbb'",
      "Allow dynamic-group id ocid1.dynamicgroup.oc1..aaaaaaaadeploy to use clusters in compartment id ocid1.compartment.oc1..aaaaaaaastaging",
    ])
    error_message = "Admins may manage the compartment's clusters and read the data key; the deploy identity may only use the clusters."
  }
  assert {
    condition     = oci_identity_policy.access.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && oci_identity_policy.access.name == "nexgile-staging-cluster-access" && oci_identity_policy.keys.name == "nexgile-staging-cluster-keys"
    error_message = "Both policies live in the environment's compartment, named after the cluster."
  }
}

run "a_user_is_refused_as_an_identity" {
  command = plan
  variables {
    admin_identities = ["ocid1.user.oc1..aaaaaaaaperson"]
  }
  expect_failures = [oci_identity_policy.access]
}

run "a_key_that_is_not_a_vault_key_is_refused" {
  command = plan
  variables {
    kms_key_id = "ocid1.vault.oc1.iad.vaultaaaa.keybbbb"
  }
  expect_failures = [oci_containerengine_cluster.this]
}

run "an_id_that_is_not_a_subnet_is_refused" {
  command = plan
  variables {
    subnet_ids = ["ocid1.vcn.oc1.iad.vcn", "ocid1.subnet.oc1.iad.private2"]
  }
  expect_failures = [data.oci_core_subnet.private]
}

run "subnets_of_two_networks_are_refused" {
  command = plan
  override_data {
    target = data.oci_core_subnet.private[1]
    values = { vcn_id = "ocid1.vcn.oc1.iad.other", cidr_block = "10.20.16.0/20" }
  }
  expect_failures = [oci_containerengine_cluster.this]
}

run "a_subnet_inside_the_services_range_is_refused" {
  command = plan
  override_data {
    target = data.oci_core_subnet.private[1]
    values = { vcn_id = "ocid1.vcn.oc1.iad.vcn", cidr_block = "10.96.16.0/20" }
  }
  expect_failures = [oci_containerengine_cluster.this]
}

run "a_network_around_the_services_range_is_refused" {
  command = plan
  override_data {
    target = data.oci_core_subnet.private[0]
    values = { vcn_id = "ocid1.vcn.oc1.iad.vcn", cidr_block = "10.0.0.0/8" }
  }
  expect_failures = [oci_containerengine_cluster.this]
}

run "a_subnet_next_to_the_services_range_is_accepted" {
  command = plan
  override_data {
    target = data.oci_core_subnet.private[0]
    values = { vcn_id = "ocid1.vcn.oc1.iad.vcn", cidr_block = "10.95.240.0/20" }
  }
  override_data {
    target = data.oci_core_subnet.private[1]
    values = { vcn_id = "ocid1.vcn.oc1.iad.vcn", cidr_block = "10.97.0.0/20" }
  }
  assert {
    condition     = oci_containerengine_cluster.this.name == "nexgile-staging"
    error_message = "Ranges that only touch the services' range plan."
  }
}

run "a_version_oke_does_not_offer_is_refused" {
  command = plan
  variables {
    kubernetes_version = "1.40"
  }
  expect_failures = [oci_containerengine_cluster.this]
}

run "a_version_with_no_node_image_is_refused" {
  command = plan
  override_data {
    target = data.oci_containerengine_node_pool_option.system
    values = {
      sources = [{ image_id = "ocid1.image.oc1.iad.arm", source_name = "Oracle-Linux-8.10-aarch64-2026.11.25-0-OKE-1.37.10-913", source_type = "IMAGE" }]
    }
  }
  expect_failures = [oci_containerengine_node_pool.system]
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.cluster_id == "nexgile-staging" && output.api_endpoint == "https://10.20.0.5:6443" && output.ca_certificate == "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t"
    error_message = "The outputs are the cluster's name, its private API address and its CA from the kubeconfig OKE gives."
  }
  assert {
    condition     = output.namespaces.runners == "nexgile-runners" && output.namespaces.services == tolist(["nexgile-platform-api"])
    error_message = "The namespaces come from the contract."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
