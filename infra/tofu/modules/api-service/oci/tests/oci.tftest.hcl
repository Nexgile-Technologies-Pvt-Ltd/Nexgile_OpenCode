# Tests of the Oracle Cloud api-service folder (OPS-02 M2) on mocked oci and
# kubernetes providers: no tenancy, no cluster.

mock_provider "oci" {
  mock_data "oci_containerengine_clusters" {
    defaults = {
      # The cluster as cluster/oci makes it; the rest of its fields are empty.
      clusters = [{
        id                            = "ocid1.cluster.oc1.iad.cluster", name = "nexgile-staging", vcn_id = "ocid1.vcn.oc1.iad.vcn", kubernetes_version = "v1.37.10", kms_key_id = "ocid1.key.oc1.iad.vaultaaaa.keybbbb",
        available_kubernetes_upgrades = [], cluster_pod_network_options = [], compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", defined_tags = {}, endpoint_config = [], endpoints = [], freeform_tags = {},
        image_policy_config           = [], lifecycle_details = "", metadata = [], open_id_connect_discovery_endpoint = "", open_id_connect_discovery_key = "", options = [], state = "ACTIVE", system_tags = {}, type = "ENHANCED_CLUSTER",
      }]
    }
  }
  mock_data "oci_core_network_security_groups" {
    defaults = {
      network_security_groups = [{ id = "ocid1.networksecuritygroup.oc1.iad.cluster", display_name = "nexgile-staging-nodes", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", vcn_id = "ocid1.vcn.oc1.iad.vcn", state = "AVAILABLE", defined_tags = {}, freeform_tags = {}, time_created = "" }]
    }
  }
  mock_data "oci_core_subnet" {
    defaults = {
      vcn_id     = "ocid1.vcn.oc1.iad.vcn"
      cidr_block = "10.20.32.0/20"
    }
  }
  mock_data "oci_core_services" {
    defaults = {
      services = [{ cidr_block = "all-iad-services-in-oracle-services-network", description = "All services", id = "ocid1.service.oc1.iad.all", name = "All IAD Services In Oracle Services Network" }]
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
        { image_id = "ocid1.image.oc1.iad.other", source_name = "Oracle-Linux-8.10-2026.11.28-0-OKE-1.37.2-915", source_type = "IMAGE" },
      ]
    }
  }
  mock_data "oci_vault_secret" {
    defaults = {
      vault_id    = "ocid1.vault.oc1.iad.vaultaaaa"
      secret_name = "nexgile-staging-SECRET"
    }
  }
  mock_resource "oci_core_network_security_group" {
    defaults = {
      id = "ocid1.networksecuritygroup.oc1.iad.service"
    }
  }
  mock_resource "oci_load_balancer_load_balancer" {
    defaults = {
      id = "ocid1.loadbalancer.oc1.iad.api"
    }
  }
  mock_resource "oci_logging_log_group" {
    defaults = {
      id = "ocid1.loggroup.oc1.iad.api"
    }
  }

  # The cluster's own groups (cluster/oci's), each with its own id.
  override_data {
    target = data.oci_core_network_security_groups.cluster["api"]
    values = {
      network_security_groups = [{ id = "ocid1.networksecuritygroup.oc1.iad.clusterapi", display_name = "nexgile-staging-api", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", vcn_id = "ocid1.vcn.oc1.iad.vcn", state = "AVAILABLE", defined_tags = {}, freeform_tags = {}, time_created = "" }]
    }
  }
  override_data {
    target = data.oci_core_network_security_groups.cluster["nodes"]
    values = {
      network_security_groups = [{ id = "ocid1.networksecuritygroup.oc1.iad.clusternodes", display_name = "nexgile-staging-nodes", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", vcn_id = "ocid1.vcn.oc1.iad.vcn", state = "AVAILABLE", defined_tags = {}, freeform_tags = {}, time_created = "" }]
    }
  }
  override_data {
    target = data.oci_core_network_security_groups.cluster["pods"]
    values = {
      network_security_groups = [{ id = "ocid1.networksecuritygroup.oc1.iad.clusterpods", display_name = "nexgile-staging-pods", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", vcn_id = "ocid1.vcn.oc1.iad.vcn", state = "AVAILABLE", defined_tags = {}, freeform_tags = {}, time_created = "" }]
    }
  }
  override_data {
    target = data.oci_core_subnet.internal_allowed["0"]
    values = {
      vcn_id     = "ocid1.vcn.oc1.iad.vcn"
      cidr_block = "10.20.64.0/20"
    }
  }
  override_data {
    target = data.oci_core_subnet.internal_allowed["1"]
    values = {
      vcn_id     = "ocid1.vcn.oc1.iad.vcn"
      cidr_block = "10.20.80.0/20"
    }
  }
  override_data {
    target = data.oci_core_subnet.private["1"]
    values = {
      vcn_id     = "ocid1.vcn.oc1.iad.vcn"
      cidr_block = "10.20.48.0/20"
    }
  }
  override_resource {
    target = oci_core_network_security_group.load_balancer
    values = {
      id = "ocid1.networksecuritygroup.oc1.iad.apilb"
    }
  }

  # Each secret's name in the environment's vault (secrets/oci's).
  override_data {
    target = data.oci_vault_secret.refs["DATABASE_URL"]
    values = { vault_id = "ocid1.vault.oc1.iad.vaultaaaa", secret_name = "nexgile-staging-DATABASE_URL" }
  }
  override_data {
    target = data.oci_vault_secret.refs["PLATFORM_MASTER_KEY"]
    values = { vault_id = "ocid1.vault.oc1.iad.vaultaaaa", secret_name = "nexgile-staging-PLATFORM_MASTER_KEY" }
  }
  override_data {
    target = data.oci_vault_secret.refs["OBJECT_STORAGE_ACCESS_KEY_ID"]
    values = { vault_id = "ocid1.vault.oc1.iad.vaultaaaa", secret_name = "nexgile-staging-OBJECT_STORAGE_ACCESS_KEY_ID" }
  }
  override_data {
    target = data.oci_vault_secret.refs["OBJECT_STORAGE_SECRET_ACCESS_KEY"]
    values = { vault_id = "ocid1.vault.oc1.iad.vaultaaaa", secret_name = "nexgile-staging-OBJECT_STORAGE_SECRET_ACCESS_KEY" }
  }
  override_data {
    target = data.oci_vault_secret.refs["INTERNAL_TLS_CERT"]
    values = { vault_id = "ocid1.vault.oc1.iad.vaultaaaa", secret_name = "nexgile-staging-INTERNAL_TLS_CERT" }
  }
  override_data {
    target = data.oci_vault_secret.refs["INTERNAL_TLS_KEY"]
    values = { vault_id = "ocid1.vault.oc1.iad.vaultaaaa", secret_name = "nexgile-staging-INTERNAL_TLS_KEY" }
  }
}

mock_provider "kubernetes" {}

variables {
  env                         = "staging"
  cluster_id                  = "nexgile-staging"
  image                       = "iad.ocir.io/nxtenancy/nexgile-staging/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu                         = 1
  memory_mb                   = 2048
  min_instances               = 1
  max_instances               = 4
  subnet_ids                  = ["ocid1.subnet.oc1.iad.private1", "ocid1.subnet.oc1.iad.private2"]
  internal_allowed_subnet_ids = ["ocid1.subnet.oc1.iad.runner1", "ocid1.subnet.oc1.iad.runner2"]
  identity                    = { id = "ocid1.group.oc1..aaaaaaaaapistorage" }
  origin_host_name            = "api-origin.staging.example.com"
  certificate_id              = "ocid1.certificate.oc1.iad.apiorigin"
  env_vars                    = { PLATFORM_PUBLIC_URL = "https://app.staging.example.com" }
  secret_refs = {
    DATABASE_URL                     = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaadatabaseurl" }
    PLATFORM_MASTER_KEY              = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaamasterkey" }
    OBJECT_STORAGE_ACCESS_KEY_ID     = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaastoragekeyid" }
    OBJECT_STORAGE_SECRET_ACCESS_KEY = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaastoragesecret" }
  }
  internal_tls = {
    cert_ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaatlscert"
    key_ref  = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaatlskey"
  }
  oci = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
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
  expect_failures = [data.oci_containerengine_clusters.this]
}

run "it_finds_the_cluster_and_its_groups_by_name" {
  command = plan

  assert {
    condition     = data.oci_containerengine_clusters.this.name == "nexgile-staging" && data.oci_containerengine_clusters.this.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && data.oci_containerengine_clusters.this.state == tolist(["ACTIVE"])
    error_message = "The active cluster named cluster_id, in the environment's compartment."
  }
  assert {
    condition     = { for k, d in data.oci_core_network_security_groups.cluster : k => d.display_name } == { api = "nexgile-staging-api", nodes = "nexgile-staging-nodes", pods = "nexgile-staging-pods" } && alltrue([for d in data.oci_core_network_security_groups.cluster : d.vcn_id == "ocid1.vcn.oc1.iad.vcn"])
    error_message = "cluster/oci's groups, by their names, in the cluster's network."
  }
}

run "the_service_gets_a_node_pool_of_its_own" {
  command = plan

  assert {
    condition     = oci_containerengine_node_pool.this.name == "nexgile-platform-api" && oci_containerengine_node_pool.this.cluster_id == "ocid1.cluster.oc1.iad.cluster" && oci_containerengine_node_pool.this.kubernetes_version == "v1.37.10" && oci_containerengine_node_pool.this.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging"
    error_message = "A pool of its own in the cluster, on the cluster's version, in the environment's compartment."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.this.node_config_details).nsg_ids == toset(["ocid1.networksecuritygroup.oc1.iad.clusternodes", "ocid1.networksecuritygroup.oc1.iad.service"])
    error_message = "The pool's nodes are in the cluster's node group (kubelet, API, image pulls) and the service's own."
  }
  assert {
    condition = (
      one(one(oci_containerengine_node_pool.this.node_config_details).node_pool_pod_network_option_details).cni_type == "OCI_VCN_IP_NATIVE" &&
      toset(one(one(oci_containerengine_node_pool.this.node_config_details).node_pool_pod_network_option_details).pod_nsg_ids) == toset(["ocid1.networksecuritygroup.oc1.iad.service"]) &&
      toset(one(one(oci_containerengine_node_pool.this.node_config_details).node_pool_pod_network_option_details).pod_subnet_ids) == toset(["ocid1.subnet.oc1.iad.private1"]) &&
      one(one(oci_containerengine_node_pool.this.node_config_details).node_pool_pod_network_option_details).max_pods_per_node == 31
    )
    error_message = "The service's pods are in its group alone (not the cluster's pod group), in the first private subnet."
  }
  assert {
    condition     = strcontains(base64decode(oci_containerengine_node_pool.this.node_metadata["user_data"]), "--register-with-taints=nexgile.com/host-pool=platform-api:NoSchedule") && strcontains(base64decode(oci_containerengine_node_pool.this.node_metadata["user_data"]), "/opc/v2/instance/metadata/oke_init_script")
    error_message = "OKE's start script registers each node with the pool's taint, so no runner or other service shares a host with it."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.this.initial_node_labels).key == "nexgile.com/host-pool" && one(oci_containerengine_node_pool.this.initial_node_labels).value == "platform-api"
    error_message = "The pool's nodes carry its label."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].node_selector["nexgile.com/host-pool"] == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].toleration[0].value == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].toleration[0].effect == "NoSchedule"
    error_message = "The service's pods land on its pool only."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.this.node_source_details).image_id == "ocid1.image.oc1.iad.new" && one(oci_containerengine_node_pool.this.node_source_details).boot_volume_size_in_gbs == "64"
    error_message = "The newest Oracle Linux image for the cluster's version (not an older one, an Arm one or another version's)."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.this.node_config_details).kms_key_id == "ocid1.key.oc1.iad.vaultaaaa.keybbbb" && one(oci_containerengine_node_pool.this.node_config_details).is_pv_encryption_in_transit_enabled && oci_containerengine_node_pool.this.node_metadata["areLegacyImdsEndpointsDisabled"] == "true"
    error_message = "Boot volumes encrypted with the cluster's data key, in transit too; instance metadata through its v2 endpoints only."
  }
  assert {
    condition     = { for p in one(oci_containerengine_node_pool.this.node_config_details).placement_configs : p.availability_domain => p.subnet_id } == { "Uocm:US-ASHBURN-AD-1" = "ocid1.subnet.oc1.iad.private1", "Uocm:US-ASHBURN-AD-2" = "ocid1.subnet.oc1.iad.private2", "Uocm:US-ASHBURN-AD-3" = "ocid1.subnet.oc1.iad.private1" }
    error_message = "Nodes may start in every availability domain, in the private subnets."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.this.node_pool_cycling_details).is_node_cycling_enabled && one(oci_containerengine_node_pool.this.node_pool_cycling_details).maximum_surge == "1" && one(oci_containerengine_node_pool.this.node_pool_cycling_details).maximum_unavailable == "0"
    error_message = "Upgrades replace one node at a time, a new one first."
  }
  assert {
    condition     = oci_containerengine_node_pool.this.freeform_tags["nexgile_service"] == "platform-api" && oci_containerengine_node_pool.this.freeform_tags["nexgile_cost-center"] == "cloud"
    error_message = "The pool carries the tags."
  }
}

run "each_node_holds_one_instance_and_one_node_more_for_a_rollout" {
  command = plan

  assert {
    condition     = one(oci_containerengine_node_pool.this.node_config_details).size == 5
    error_message = "max_instances nodes and one for a rollout's new pod (no Cluster Autoscaler on the cluster)."
  }
  assert {
    condition     = one(oci_containerengine_node_pool.this.node_shape_config).ocpus == 1 && one(oci_containerengine_node_pool.this.node_shape_config).memory_in_gbs == 6 && oci_containerengine_node_pool.this.node_shape == "VM.Standard.E5.Flex"
    error_message = "One OCPU (two vCPUs) and 6 GB: the pod's CPU and memory, one vCPU and 4 GB more."
  }
}

run "a_large_service_gets_large_nodes" {
  command = plan
  variables {
    cpu           = 4
    memory_mb     = 8192
    max_instances = 10
  }

  assert {
    condition     = one(oci_containerengine_node_pool.this.node_shape_config).ocpus == 3 && one(oci_containerengine_node_pool.this.node_shape_config).memory_in_gbs == 12 && one(oci_containerengine_node_pool.this.node_config_details).size == 11
    error_message = "Three OCPUs for four vCPUs and one more, 12 GB for 8 GB and 4 more, eleven nodes."
  }
}

run "memory_beyond_64_gb_per_ocpu_takes_another_ocpu" {
  command = plan
  variables {
    cpu       = 0.25
    memory_mb = 65536
  }

  assert {
    condition     = one(oci_containerengine_node_pool.this.node_shape_config).ocpus == 2 && one(oci_containerengine_node_pool.this.node_shape_config).memory_in_gbs == 68
    error_message = "An E5 OCPU carries at most 64 GB."
  }
}

run "it_runs_as_its_own_workload_identity_which_reads_its_own_secrets" {
  command = plan

  assert {
    condition     = oci_identity_policy.secrets[0].name == "nexgile-staging-platform-api-secrets" && oci_identity_policy.secrets[0].compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && length(oci_identity_policy.secrets[0].statements) == 6
    error_message = "One policy, in the environment's compartment, with a statement per secret."
  }
  assert {
    condition     = contains(oci_identity_policy.secrets[0].statements, "Allow any-user to read secret-bundles in compartment id ocid1.compartment.oc1..aaaaaaaastaging where ALL {request.principal.type = 'workload', request.principal.namespace = 'nexgile-platform-api', request.principal.service_account = 'platform-api', request.principal.cluster_id = 'ocid1.cluster.oc1.iad.cluster', target.secret.id = 'ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaadatabaseurl'}")
    error_message = "The service's pods in this cluster, and no other principal, read DATABASE_URL by its OCID."
  }
  assert {
    condition = [for s in oci_identity_policy.secrets[0].statements : regex("target\\.secret\\.id = '([^']+)'", s)[0]] == [
      "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaadatabaseurl", "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaatlscert", "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaatlskey",
      "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaastoragekeyid", "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaastoragesecret", "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaamasterkey",
    ]
    error_message = "Each of its secrets and the internal listener's certificate and key, one by one, and nothing else."
  }
  assert {
    condition     = alltrue([for s in oci_identity_policy.secrets[0].statements : startswith(s, "Allow any-user to read secret-bundles in compartment id ocid1.compartment.oc1..aaaaaaaastaging where ALL {request.principal.type = 'workload', request.principal.namespace = 'nexgile-platform-api', request.principal.service_account = 'platform-api', request.principal.cluster_id = 'ocid1.cluster.oc1.iad.cluster', ") && !strcontains(s, "manage") && !strcontains(s, "secret-family") && !strcontains(s, "keys")])
    error_message = "Only reads of secret bundles, by the service's workload, never a manage, the whole family or the key."
  }
  assert {
    condition     = kubernetes_service_account_v1.this.metadata[0].name == "platform-api" && kubernetes_service_account_v1.this.metadata[0].namespace == "nexgile-platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].service_account_name == "platform-api"
    error_message = "The pods run as the account the policy names."
  }
}

run "without_an_identity_the_secrets_still_go_to_the_workload" {
  command = plan
  variables {
    identity = null
    secret_refs = {
      DATABASE_URL = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaadatabaseurl" }
    }
  }

  assert {
    condition     = length(oci_identity_policy.secrets[0].statements) == 3 && alltrue([for s in oci_identity_policy.secrets[0].statements : strcontains(s, "request.principal.type = 'workload'")])
    error_message = "The workload reads DATABASE_URL and the internal listener's certificate and key."
  }
}

run "a_service_without_secrets_has_no_policy_and_no_mount" {
  command = plan
  variables {
    name             = "knowledge-extract"
    identity         = null
    secret_refs      = {}
    internal_tls     = null
    public           = false
    allowed_callers  = ["ocid1.networksecuritygroup.oc1.iad.caller"]
    origin_host_name = null
    certificate_id   = null
  }

  assert {
    condition     = length(oci_identity_policy.secrets) == 0 && length(kubernetes_manifest.secrets) == 0 && length(kubernetes_deployment_v1.this.spec[0].template[0].spec[0].volume) == 1
    error_message = "No policy, no SecretProviderClass and no secrets volume."
  }
}

run "secrets_are_files_from_vault_never_kubernetes_secrets" {
  command = plan

  assert {
    condition     = kubernetes_manifest.secrets[0].manifest.spec.provider == "oci" && kubernetes_manifest.secrets[0].manifest.spec.parameters.authType == "workload" && kubernetes_manifest.secrets[0].manifest.spec.parameters.vaultId == "ocid1.vault.oc1.iad.vaultaaaa"
    error_message = "Oracle's provider for the Secrets Store CSI driver reads the environment's vault as the pod's workload identity."
  }
  assert {
    condition = yamldecode(kubernetes_manifest.secrets[0].manifest.spec.parameters.secrets) == [
      { name = "nexgile-staging-DATABASE_URL", fileName = "DATABASE_URL" },
      { name = "nexgile-staging-INTERNAL_TLS_CERT", fileName = "INTERNAL_TLS_CERT" },
      { name = "nexgile-staging-INTERNAL_TLS_KEY", fileName = "INTERNAL_TLS_KEY" },
      { name = "nexgile-staging-OBJECT_STORAGE_ACCESS_KEY_ID", fileName = "OBJECT_STORAGE_ACCESS_KEY_ID" },
      { name = "nexgile-staging-OBJECT_STORAGE_SECRET_ACCESS_KEY", fileName = "OBJECT_STORAGE_SECRET_ACCESS_KEY" },
      { name = "nexgile-staging-PLATFORM_MASTER_KEY", fileName = "PLATFORM_MASTER_KEY" },
    ]
    error_message = "Each secret, and the internal listener's certificate and key, by its name in the vault, mounted by its contract name."
  }
  assert {
    condition     = one([for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e.value if e.name == "PLATFORM_INTERNAL_TLS_KEY"]) == "/run/secrets/nexgile/INTERNAL_TLS_KEY"
    error_message = "platform-api serves the internal listener with TLS from the mounted key (D2)."
  }
  assert {
    condition     = one([for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e.value if e.name == "DATABASE_URL_FILE"]) == "/run/secrets/nexgile/DATABASE_URL" && length([for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e if e.name == "DATABASE_URL"]) == 0
    error_message = "The service reads <NAME>_FILE; no secret value is in its environment."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].volume[1].csi[0].driver == "secrets-store.csi.k8s.io" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].volume[1].csi[0].volume_attributes["secretProviderClass"] == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].volume_mount[1].mount_path == "/run/secrets/nexgile" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].volume_mount[1].read_only
    error_message = "Secrets are mounted read-only at /run/secrets/nexgile."
  }
}

run "secrets_in_two_vaults_are_refused" {
  command = plan
  override_data {
    target = data.oci_vault_secret.refs["PLATFORM_MASTER_KEY"]
    values = { vault_id = "ocid1.vault.oc1.iad.othervault", secret_name = "nexgile-staging-PLATFORM_MASTER_KEY" }
  }
  expect_failures = [kubernetes_manifest.secrets]
}

run "a_secret_that_is_not_a_vault_secret_is_refused" {
  command = plan
  variables {
    secret_refs = {
      DATABASE_URL                     = { ref = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/DATABASE_URL-AbCdEf" }
      OBJECT_STORAGE_ACCESS_KEY_ID     = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaastoragekeyid" }
      OBJECT_STORAGE_SECRET_ACCESS_KEY = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaastoragesecret" }
    }
  }
  expect_failures = [data.oci_vault_secret.refs]
}

run "a_tls_key_that_is_not_a_vault_secret_is_refused" {
  command = plan
  variables {
    internal_tls = { cert_ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaatlscert", key_ref = "/etc/tls/key.pem" }
  }
  expect_failures = [data.oci_vault_secret.refs]
}

run "a_secret_as_env_is_refused_on_oci" {
  command = plan
  variables {
    identity = null
    secret_refs = {
      DATABASE_URL = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaadatabaseurl", as = "env" }
    }
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "more_secrets_than_a_policy_holds_are_refused" {
  command = plan
  variables {
    identity    = null
    secret_refs = { for i in range(49) : format("SECRET_%02d", i) => { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaasecret${i}" } }
  }
  expect_failures = [oci_identity_policy.secrets]
}

run "an_identity_that_is_not_a_group_is_refused" {
  command = plan
  variables {
    identity = { id = "ocid1.dynamicgroup.oc1..aaaaaaaaapistorage" }
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "an_identity_without_its_customer_secret_key_is_refused" {
  command = plan
  variables {
    secret_refs = {
      DATABASE_URL                 = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaadatabaseurl" }
      OBJECT_STORAGE_ACCESS_KEY_ID = { ref = "ocid1.vaultsecret.oc1.iad.amaaaaaaaaaaaaaaaastoragekeyid" }
    }
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "the_pod_runs_locked_down" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "The namespace enforces the restricted Pod Security Standard."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].run_as_user == "1000" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].seccomp_profile[0].type == "RuntimeDefault"
    error_message = "The image's unprivileged user, with the runtime's seccomp profile."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].read_only_root_filesystem && !kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].allow_privilege_escalation && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].capabilities[0].drop == tolist(["ALL"])
    error_message = "A read-only root, no privilege escalation and no capabilities."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].resources[0].limits["memory"] == "2048Mi" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].image == var.image
    error_message = "The image by digest, with the memory asked."
  }
}

run "it_scales_between_min_and_max_and_drains_one_at_a_time" {
  command = plan

  assert {
    condition     = kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].min_replicas == 1 && kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].max_replicas == 4
    error_message = "The autoscaler keeps min_instances to max_instances."
  }
  assert {
    condition     = kubernetes_pod_disruption_budget_v1.this.spec[0].max_unavailable == "1" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].topology_spread_constraint[0].topology_key == "topology.kubernetes.io/zone" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].topology_spread_constraint[1].topology_key == "oci.oraclecloud.com/fault-domain"
    error_message = "One instance down at a time, spread over the availability domains and their fault domains."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].readiness_probe[0].http_get[0].path == "/readyz" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].liveness_probe[0].http_get[0].path == "/healthz"
    error_message = "The probes use the contract's paths."
  }
}

run "only_the_cdn_reaches_the_private_load_balancer" {
  command = plan

  assert {
    condition     = oci_load_balancer_load_balancer.this[0].is_private && oci_load_balancer_load_balancer.this[0].subnet_ids == tolist(["ocid1.subnet.oc1.iad.private1"]) && oci_load_balancer_load_balancer.this[0].network_security_group_ids == toset(["ocid1.networksecuritygroup.oc1.iad.apilb"])
    error_message = "A private load balancer in the first private subnet (OCI subnets are regional), in its own group."
  }
  assert {
    condition     = oci_load_balancer_load_balancer.this[0].shape == "flexible" && one(oci_load_balancer_load_balancer.this[0].shape_details).minimum_bandwidth_in_mbps == 10 && one(oci_load_balancer_load_balancer.this[0].shape_details).maximum_bandwidth_in_mbps == 100 && !oci_load_balancer_load_balancer.this[0].is_delete_protection_enabled
    error_message = "A flexible shape from 10 to 100 Mbps; staging's may be deleted."
  }
  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if r.network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.apilb" && r.direction == "INGRESS"]) == 0
    error_message = "Nothing here admits anyone to the load balancer: the CDN's module admits its own load balancer's group, and only it."
  }
  assert {
    condition     = oci_core_network_security_group_security_rule.this["lb-out"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.apilb" && oci_core_network_security_group_security_rule.this["lb-out"].destination == "ocid1.networksecuritygroup.oc1.iad.service" && one(one(oci_core_network_security_group_security_rule.this["lb-out"].tcp_options).destination_port_range).min == 8080
    error_message = "The load balancer reaches the service's public listener only."
  }
  assert {
    condition     = oci_core_network_security_group_security_rule.this["lb-in"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.service" && oci_core_network_security_group_security_rule.this["lb-in"].source == "ocid1.networksecuritygroup.oc1.iad.apilb" && oci_core_network_security_group_security_rule.this["lb-in"].source_type == "NETWORK_SECURITY_GROUP" && one(one(oci_core_network_security_group_security_rule.this["lb-in"].tcp_options).destination_port_range).max == 8080
    error_message = "The pods admit the load balancer on the public listener."
  }
}

run "the_ingress_controller_serves_https_on_the_load_balancer_opentofu_made" {
  command = plan

  assert {
    condition = (
      kubernetes_ingress_class_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/id"] == "ocid1.loadbalancer.oc1.iad.api" &&
      kubernetes_ingress_class_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/network-security-group-ids"] == "ocid1.networksecuritygroup.oc1.iad.apilb" &&
      kubernetes_ingress_class_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/delete-protection-enabled"] == "true" &&
      jsondecode(kubernetes_ingress_class_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/freeform-tags"])["nexgile_env"] == "staging" &&
      kubernetes_ingress_class_v1.this[0].spec[0].controller == "oci.oraclecloud.com/native-ingress-controller"
    )
    error_message = "The class names OpenTofu's load balancer with its group and tags, so the controller changes neither, and keeps it if the class goes."
  }
  assert {
    condition = (
      kubernetes_manifest.ingress_parameters[0].manifest.spec.loadBalancerName == "nexgile-staging-platform-api" &&
      kubernetes_manifest.ingress_parameters[0].manifest.spec.isPrivate &&
      kubernetes_manifest.ingress_parameters[0].manifest.spec.subnetId == "ocid1.subnet.oc1.iad.private1" &&
      kubernetes_manifest.ingress_parameters[0].manifest.spec.minBandwidthMbps == 10 &&
      kubernetes_manifest.ingress_parameters[0].manifest.spec.maxBandwidthMbps == 100 &&
      oci_load_balancer_load_balancer.this[0].display_name == "nexgile-staging-platform-api"
    )
    error_message = "The class's parameters match the load balancer, so the controller renames and reshapes nothing."
  }
  assert {
    condition = (
      kubernetes_ingress_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/certificate-ocid"] == "ocid1.certificate.oc1.iad.apiorigin" &&
      kubernetes_ingress_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/https-listener-port"] == "443" &&
      jsondecode(kubernetes_ingress_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/listener-ssl-config"]) == { cipherSuiteName = "oci-tls-12-13-ssl-cipher-suite-v3", protocols = ["TLSv1.2", "TLSv1.3"] }
    )
    error_message = "HTTPS on 443 with the origin host's certificate, TLS 1.2 or later with forward-secret ciphers only."
  }
  assert {
    condition     = kubernetes_ingress_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/listener-connection-idle-timeout"] == "3600" && kubernetes_ingress_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/healthcheck-path"] == "/readyz" && kubernetes_ingress_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/healthcheck-port"] == "8080"
    error_message = "WebSockets stay open; the load balancer probes the readiness path on the public listener."
  }
  assert {
    condition     = kubernetes_ingress_v1.this[0].spec[0].rule[0].http[0].path[0].path == "/" && kubernetes_ingress_v1.this[0].spec[0].rule[0].http[0].path[0].backend[0].service[0].name == "platform-api" && kubernetes_ingress_v1.this[0].spec[0].rule[0].http[0].path[0].backend[0].service[0].port[0].number == 8080 && kubernetes_ingress_v1.this[0].spec[0].ingress_class_name == "nexgile-platform-api"
    error_message = "Every path to the service's public listener, never the internal one."
  }
  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].labels["podreadiness.ingress.oraclecloud.com/pod-readiness-gate-inject"] == "enabled"
    error_message = "A new pod is ready only once the load balancer finds it healthy, so a rollout never empties the backend set."
  }
}

run "an_idle_timeout_reaches_the_listener" {
  command = plan
  variables {
    lb_idle_timeout_seconds = 120
  }

  assert {
    condition     = kubernetes_ingress_v1.this[0].metadata[0].annotations["oci-native-ingress.oraclecloud.com/listener-connection-idle-timeout"] == "120"
    error_message = "lb_idle_timeout_seconds is the listener's."
  }
}

run "the_load_balancer_logs_every_request_and_error" {
  command = plan

  assert {
    condition     = toset(keys(oci_logging_log.load_balancer)) == toset(["access", "error"]) && alltrue([for k, l in oci_logging_log.load_balancer : one(one(l.configuration).source).resource == "ocid1.loadbalancer.oc1.iad.api" && one(one(l.configuration).source).service == "loadbalancer" && one(one(l.configuration).source).category == k && l.retention_duration == 90 && l.is_enabled])
    error_message = "Access and error logs of the load balancer, kept 90 days."
  }
  assert {
    condition     = oci_logging_log_group.this[0].compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging" && alltrue([for l in oci_logging_log.load_balancer : l.log_group_id == "ocid1.loggroup.oc1.iad.api"])
    error_message = "In a log group of the environment's compartment."
  }
}

run "the_internal_listener_is_reached_only_from_internal_allowed_subnets" {
  command = plan

  assert {
    condition = (
      oci_core_network_security_group_security_rule.this["internal-0-in"].source == "10.20.64.0/20" &&
      oci_core_network_security_group_security_rule.this["internal-1-in"].source == "10.20.80.0/20" &&
      alltrue([for k in ["internal-0-in", "internal-1-in"] : one(one(oci_core_network_security_group_security_rule.this[k].tcp_options).destination_port_range).min == 8081 && oci_core_network_security_group_security_rule.this[k].direction == "INGRESS" && oci_core_network_security_group_security_rule.this[k].source_type == "CIDR_BLOCK"])
    )
    error_message = "The internal port from internal_allowed_subnet_ids' ranges only."
  }
  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if r.direction == "INGRESS" && r.protocol == "6" && try(one(one(r.tcp_options).destination_port_range).min, 0) == 8081 && r.source_type != "CIDR_BLOCK"]) == 0
    error_message = "Never from the load balancer or another group."
  }
  assert {
    condition     = kubernetes_network_policy_v1.this.spec[0].policy_types == tolist(["Ingress"]) && kubernetes_network_policy_v1.this.spec[0].ingress[0].ports[0].port == "8080" && kubernetes_network_policy_v1.this.spec[0].ingress[1].ports[0].port == "8081" && [for f in kubernetes_network_policy_v1.this.spec[0].ingress[1].from : f.ip_block[0].cidr] == ["10.20.64.0/20", "10.20.80.0/20"]
    error_message = "The NetworkPolicy admits the public listener and, apart, the internal one."
  }
  assert {
    condition     = alltrue([for i in kubernetes_network_policy_v1.this.spec[0].ingress : alltrue([for f in i.from : length(f.ip_block) == 0 || !contains(["0.0.0.0/0", "::/0"], f.ip_block[0].cidr)])])
    error_message = "No open range reaches either listener."
  }
  assert {
    condition = (
      length(kubernetes_network_policy_v1.this.spec[0].ingress) == 3 &&
      kubernetes_network_policy_v1.this.spec[0].ingress[2].ports[0].port == "8081" &&
      kubernetes_network_policy_v1.this.spec[0].ingress[2].from[0].namespace_selector[0].match_labels == tomap({ "kubernetes.io/metadata.name" = "nexgile-observability" }) &&
      kubernetes_network_policy_v1.this.spec[0].ingress[2].from[0].pod_selector[0].match_labels == tomap({ "app.kubernetes.io/name" = "nexgile-otel-collector" })
    )
    error_message = "OPS-04's collector, and only its pods, reach the internal listener for /metrics."
  }
  assert {
    condition     = output.environment["PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES"] == "1" && output.environment["PLATFORM_INTERNAL_PORT"] == "8081"
    error_message = "The pod listens on its interfaces, and the groups and the NetworkPolicy keep the internal listener private."
  }
}

run "without_internal_allowed_subnets_only_the_collector_reaches_the_internal_listener" {
  command = plan
  variables {
    internal_allowed_subnet_ids = []
  }

  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if startswith(k, "internal-")]) == 0 && length(kubernetes_network_policy_v1.this.spec[0].ingress) == 2
    error_message = "No range admitted; the collector on the pod's own node still scrapes /metrics."
  }
}

run "out_to_the_cluster_oracle_services_postgres_and_the_internet" {
  command = plan

  assert {
    condition = alltrue([for k, port in { "api-6443" = 6443, "api-12250" = 12250 } : (
      oci_core_network_security_group_security_rule.this["${k}-out"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.service" &&
      oci_core_network_security_group_security_rule.this["${k}-out"].destination == "ocid1.networksecuritygroup.oc1.iad.clusterapi" &&
      oci_core_network_security_group_security_rule.this["${k}-in"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.clusterapi" &&
      oci_core_network_security_group_security_rule.this["${k}-in"].source == "ocid1.networksecuritygroup.oc1.iad.service" &&
      one(one(oci_core_network_security_group_security_rule.this["${k}-in"].tcp_options).destination_port_range).min == port
    )])
    error_message = "The pods reach the Kubernetes API (OPS-11's runner provider) and the workload identity exchange; the API's group admits them."
  }
  assert {
    condition = (
      oci_core_network_security_group_security_rule.this["dns-udp-out"].protocol == "17" &&
      one(one(oci_core_network_security_group_security_rule.this["dns-udp-out"].udp_options).destination_port_range).min == 53 &&
      oci_core_network_security_group_security_rule.this["dns-udp-out"].destination == "ocid1.networksecuritygroup.oc1.iad.clusterpods" &&
      oci_core_network_security_group_security_rule.this["dns-tcp-in"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.clusterpods" &&
      oci_core_network_security_group_security_rule.this["dns-tcp-in"].source == "ocid1.networksecuritygroup.oc1.iad.service"
    )
    error_message = "The cluster's DNS, on the system pool's pods, in both directions of the rule."
  }
  assert {
    condition     = oci_core_network_security_group_security_rule.this["osn-out"].destination_type == "SERVICE_CIDR_BLOCK" && oci_core_network_security_group_security_rule.this["osn-out"].destination == "all-iad-services-in-oracle-services-network" && one(one(oci_core_network_security_group_security_rule.this["osn-out"].tcp_options).destination_port_range).min == 443
    error_message = "Vault and Object Storage through the service gateway, on HTTPS."
  }
  assert {
    condition     = toset([for k, r in oci_core_network_security_group_security_rule.this : one(one(r.tcp_options).destination_port_range).min if startswith(k, "internet-")]) == toset([443, 587]) && alltrue([for k, r in oci_core_network_security_group_security_rule.this : r.direction == "EGRESS" && r.destination == "0.0.0.0/0" if startswith(k, "internet-")])
    error_message = "HTTPS and SMTP through the NAT."
  }
  assert {
    condition     = [for k in ["postgres-0-out", "postgres-1-out"] : oci_core_network_security_group_security_rule.this[k].destination] == ["10.20.32.0/20", "10.20.48.0/20"] && one(one(oci_core_network_security_group_security_rule.this["postgres-0-out"].tcp_options).destination_port_range).min == 5432
    error_message = "PostgreSQL in the private subnets."
  }
}

run "no_rule_admits_the_internet_and_every_rule_is_stateful" {
  command = plan

  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if r.direction == "INGRESS" && r.source == "0.0.0.0/0" && r.protocol != "1"]) == 0
    error_message = "Only path MTU discovery's ICMP comes from anywhere."
  }
  assert {
    condition     = oci_core_network_security_group_security_rule.this["mtu-in"].protocol == "1" && one(oci_core_network_security_group_security_rule.this["mtu-in"].icmp_options).type == 3 && one(oci_core_network_security_group_security_rule.this["mtu-in"].icmp_options).code == 4
    error_message = "Path MTU discovery only (ICMP type 3 code 4)."
  }
  assert {
    condition     = alltrue([for r in oci_core_network_security_group_security_rule.this : !r.stateless])
    error_message = "Every rule is stateful, so answers return and nothing else does."
  }
  assert {
    condition     = oci_core_network_security_group.service.display_name == "nexgile-staging-platform-api" && oci_core_network_security_group.service.vcn_id == "ocid1.vcn.oc1.iad.vcn" && oci_core_network_security_group.service.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging"
    error_message = "The service's group, in the cluster's network and the environment's compartment."
  }
}

run "a_service_without_internet_or_database_reaches_neither" {
  command = plan
  variables {
    internet_egress = false
    database_access = false
  }

  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if startswith(k, "internet-") || startswith(k, "postgres-")]) == 0 && length([for k, r in oci_core_network_security_group_security_rule.this : k if r.destination == "0.0.0.0/0" && r.protocol != "1"]) == 0
    error_message = "No internet and no PostgreSQL: the nodes need neither for images or Oracle's services."
  }
  assert {
    condition     = contains(keys(oci_core_network_security_group_security_rule.this), "osn-out")
    error_message = "Vault through the service gateway, for the secrets."
  }
}

run "a_service_that_is_not_public_has_no_load_balancer_and_admits_its_callers" {
  command = plan
  variables {
    name             = "knowledge-extract"
    public           = false
    allowed_callers  = ["ocid1.networksecuritygroup.oc1.iad.caller"]
    identity         = null
    origin_host_name = null
    certificate_id   = null
    internet_egress  = false
    database_access  = false
    secret_refs      = {}
    internal_tls     = null
  }

  assert {
    condition     = length(oci_load_balancer_load_balancer.this) + length(oci_core_network_security_group.load_balancer) + length(kubernetes_ingress_v1.this) + length(kubernetes_ingress_class_v1.this) + length(kubernetes_manifest.ingress_parameters) + length(oci_logging_log_group.this) + length(oci_logging_log.load_balancer) == 0
    error_message = "No load balancer, ingress or logs."
  }
  assert {
    condition = (
      oci_core_network_security_group_security_rule.this["caller-0-in"].source == "ocid1.networksecuritygroup.oc1.iad.caller" &&
      oci_core_network_security_group_security_rule.this["caller-0-out"].network_security_group_id == "ocid1.networksecuritygroup.oc1.iad.caller" &&
      oci_core_network_security_group_security_rule.this["caller-0-out"].destination == "ocid1.networksecuritygroup.oc1.iad.service" &&
      one(one(oci_core_network_security_group_security_rule.this["caller-0-out"].tcp_options).destination_port_range).min == 8080
    )
    error_message = "Its callers' group, and only it, reaches the listener."
  }
  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if startswith(k, "lb-")]) == 0
    error_message = "No load balancer rule."
  }
  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].name == "nexgile-knowledge-extract" && oci_containerengine_node_pool.this.name == "nexgile-knowledge-extract" && oci_core_network_security_group.service.display_name == "nexgile-staging-knowledge-extract" && !contains(keys(kubernetes_namespace_v1.this.metadata[0].labels), "podreadiness.ingress.oraclecloud.com/pod-readiness-gate-inject")
    error_message = "A namespace, node pool and group of its own."
  }
  assert {
    condition     = output.public_url == null && output.load_balancer == null && output.edge == null
    error_message = "No public URL, load balancer or edge limits."
  }
}

run "a_public_service_takes_no_caller_rule" {
  command = plan
  variables {
    allowed_callers = ["ocid1.networksecuritygroup.oc1.iad.caller"]
  }

  assert {
    condition     = length([for k, r in oci_core_network_security_group_security_rule.this : k if startswith(k, "caller-")]) == 0
    error_message = "A public service is reached through the load balancer only."
  }
}

run "production_keeps_its_load_balancer" {
  command = plan
  variables {
    env           = "production"
    cluster_id    = "nexgile-production"
    min_instances = 2
    oci           = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaaproduction", region = "us-ashburn-1" }
  }

  assert {
    condition     = oci_load_balancer_load_balancer.this[0].is_delete_protection_enabled && kubernetes_deployment_v1.this.spec[0].replicas == "2"
    error_message = "Production's load balancer cannot be deleted, and it starts with two instances."
  }
}

run "a_public_service_without_its_origin_host_is_refused_on_oci" {
  command = plan
  variables {
    origin_host_name = null
    certificate_id   = null
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "a_certificate_that_is_not_an_oci_certificate_is_refused" {
  command = plan
  variables {
    certificate_id = "arn:aws:acm:us-east-2:111111111111:certificate/22222222-2222-2222-2222-222222222222"
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "a_caller_that_is_not_a_network_security_group_is_refused" {
  command = plan
  variables {
    public           = false
    allowed_callers  = ["ocid1.dynamicgroup.oc1..aaaaaaaacaller"]
    origin_host_name = null
    certificate_id   = null
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "an_image_outside_container_registry_is_refused" {
  command = plan
  variables {
    image = "ghcr.io/nexgile/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "container_registry_by_its_regional_name_is_accepted" {
  command = plan
  variables {
    image = "ocir.us-ashburn-1.oci.oraclecloud.com/nxtenancy/nexgile-staging/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }

  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].image == var.image
    error_message = "Container Registry's other host name is Container Registry."
  }
}

run "a_cluster_that_is_not_found_is_refused" {
  command = plan
  override_data {
    target = data.oci_containerengine_clusters.this
    values = { clusters = [] }
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "a_cluster_without_a_data_key_is_refused" {
  command = plan
  override_data {
    target = data.oci_containerengine_clusters.this
    values = {
      clusters = [{
        id                            = "ocid1.cluster.oc1.iad.cluster", name = "nexgile-staging", vcn_id = "ocid1.vcn.oc1.iad.vcn", kubernetes_version = "v1.37.10", kms_key_id = "",
        available_kubernetes_upgrades = [], cluster_pod_network_options = [], compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", defined_tags = {}, endpoint_config = [], endpoints = [], freeform_tags = {},
        image_policy_config           = [], lifecycle_details = "", metadata = [], open_id_connect_discovery_endpoint = "", open_id_connect_discovery_key = "", options = [], state = "ACTIVE", system_tags = {}, type = "ENHANCED_CLUSTER",
      }]
    }
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "a_cluster_without_its_groups_is_refused" {
  command = plan
  override_data {
    target = data.oci_core_network_security_groups.cluster["pods"]
    values = { network_security_groups = [] }
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "subnets_outside_the_cluster_network_are_refused" {
  command = plan
  override_data {
    target = data.oci_core_subnet.private["1"]
    values = { vcn_id = "ocid1.vcn.oc1.iad.other", cidr_block = "10.30.0.0/20" }
  }
  expect_failures = [oci_core_network_security_group.service]
}

run "a_subnet_that_is_not_an_oci_subnet_is_refused" {
  command = plan
  variables {
    subnet_ids = ["subnet-0private000000000a", "ocid1.subnet.oc1.iad.private2"]
  }
  expect_failures = [data.oci_core_subnet.private]
}

run "a_runner_subnet_that_is_not_an_oci_subnet_is_refused" {
  command = plan
  variables {
    internal_allowed_subnet_ids = ["10.20.64.0/20"]
  }
  expect_failures = [data.oci_core_subnet.internal_allowed]
}

run "a_version_without_an_oracle_linux_image_is_refused" {
  command = plan
  override_data {
    target = data.oci_containerengine_node_pool_option.this
    values = {
      sources = [{ image_id = "ocid1.image.oc1.iad.other", source_name = "Oracle-Linux-8.10-2026.11.28-0-OKE-1.37.2-915", source_type = "IMAGE" }]
    }
  }
  expect_failures = [oci_containerengine_node_pool.this]
}

run "nobody_starts_a_task_by_default" {
  command = plan

  assert {
    condition     = length(kubernetes_role_v1.tasks) + length(kubernetes_role_binding_v1.tasks) + length(kubernetes_manifest.task_policy) + length(kubernetes_manifest.task_policy_binding) + length(kubernetes_network_policy_v1.tasks) == 0
    error_message = "Without task_commands no group may create a Job in the service's namespace."
  }
}

run "task_groups_start_jobs_only_through_the_admission_policy" {
  command = plan
  variables {
    task_commands = {
      "nexgile:operators"     = [{ command = ["bun", "src/admin/cli.ts"], args = true }, { command = ["bun", "scripts/launch-status.ts"], args = false }]
      "nexgile:launch-status" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }]
    }
  }

  assert {
    condition = jsonencode([for r in kubernetes_role_v1.tasks[0].rule : { groups = r.api_groups, resources = r.resources, verbs = sort(r.verbs), names = r.resource_names == null ? [] : sort(r.resource_names) }]) == jsonencode([
      { groups = ["batch"], resources = ["jobs"], verbs = sort(["create", "get", "list", "watch", "delete"]), names = [] },
      { groups = [""], resources = ["pods"], verbs = sort(["get", "list", "watch"]), names = [] },
      { groups = [""], resources = ["pods/log"], verbs = ["get"], names = [] },
      { groups = ["apps"], resources = ["deployments"], verbs = ["get"], names = ["platform-api"] },
    ])
    error_message = "The groups create, watch and delete Jobs, read pods and their logs, and read the service's own Deployment; nothing else (no exec, no secrets, no patch)."
  }
  assert {
    condition     = kubernetes_role_v1.tasks[0].metadata[0].namespace == "nexgile-platform-api" && [for s in kubernetes_role_binding_v1.tasks[0].subject : "${s.kind}/${s.name}"] == ["Group/nexgile:launch-status", "Group/nexgile:operators"]
    error_message = "The Role is in the service's namespace and bound to the task groups only."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy[0].manifest.kind == "ValidatingAdmissionPolicy" &&
      kubernetes_manifest.task_policy[0].manifest.metadata.name == "nexgile-platform-api-tasks" &&
      kubernetes_manifest.task_policy[0].manifest.spec.failurePolicy == "Fail" &&
      kubernetes_manifest.task_policy[0].manifest.spec.paramKind == { apiVersion = "apps/v1", kind = "Deployment" } &&
      kubernetes_manifest.task_policy[0].manifest.spec.matchConditions[0].expression == "request.userInfo.groups.exists(g, g in [\"nexgile:launch-status\",\"nexgile:operators\"])"
    )
    error_message = "The policy fails closed, reads the service's Deployment and judges the task groups' Jobs."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy[0].manifest.spec.variables[0] == { name = "withArgs", expression = jsonencode({ "nexgile:launch-status" = [], "nexgile:operators" = [["bun", "src/admin/cli.ts"]] }) } &&
      kubernetes_manifest.task_policy[0].manifest.spec.variables[1] == { name = "withoutArgs", expression = jsonencode({ "nexgile:launch-status" = [["bun", "scripts/launch-status.ts"]], "nexgile:operators" = [["bun", "scripts/launch-status.ts"]] }) }
    )
    error_message = "Each group's commands, with and without arguments, are the policy's."
  }
  assert {
    condition     = length(kubernetes_manifest.task_policy[0].manifest.spec.validations) == 8 + length(local.task_pod_fields) + 1 + length(local.task_container_fields) + length(local.task_container_absent) + 1
    error_message = "One rule per field tasks.tf names, besides the Job's and the command's."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy_binding[0].manifest.spec.paramRef == { name = "platform-api", namespace = "nexgile-platform-api", parameterNotFoundAction = "Deny" } &&
      kubernetes_manifest.task_policy_binding[0].manifest.spec.validationActions == ["Deny"] &&
      kubernetes_manifest.task_policy_binding[0].manifest.spec.matchResources.namespaceSelector.matchLabels == { "kubernetes.io/metadata.name" = "nexgile-platform-api" }
    )
    error_message = "The binding denies, in the service's namespace, against the live Deployment, and denies when it is missing."
  }
  assert {
    condition     = kubernetes_network_policy_v1.tasks[0].spec[0].pod_selector[0].match_labels == tomap({ "app.kubernetes.io/name" = "nexgile-platform-api-task" }) && kubernetes_network_policy_v1.tasks[0].spec[0].policy_types == tolist(["Ingress"]) && length(kubernetes_network_policy_v1.tasks[0].spec[0].ingress) == 0
    error_message = "A task's pod takes no connection."
  }
}

run "a_system_group_is_refused" {
  command = plan
  variables {
    task_commands = { "system:masters" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }] }
  }
  expect_failures = [var.task_commands]
}

run "a_command_with_shell_syntax_is_refused" {
  command = plan
  variables {
    task_commands = { "nexgile:operators" = [{ command = ["sh", "-c", "cat /run/secrets/*"], args = false }] }
  }
  expect_failures = [var.task_commands]
}

run "a_group_without_a_command_is_refused" {
  command = plan
  variables {
    task_commands = { "nexgile:operators" = [] }
  }
  expect_failures = [var.task_commands]
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.public_url == "https://api-origin.staging.example.com" && output.load_balancer.id == "ocid1.loadbalancer.oc1.iad.api"
    error_message = "The CDN's load balancer reaches the private load balancer by its OCID and the origin host's name."
  }
  assert {
    condition     = output.internal_address == "platform-api.nexgile-platform-api.svc.cluster.local:8081" && output.service_identity == "ocid1.networksecuritygroup.oc1.iad.service"
    error_message = "The internal listener's cluster address, and the service's group for postgres, runner-hosts and other callers."
  }
  assert {
    condition     = output.edge.rate_limit.requests == 1200 && output.edge.max_body.bytes == 52428800 && output.health_check.readiness_path == "/readyz"
    error_message = "The edge limits the CDN's firewall enforces, and the probed paths."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
