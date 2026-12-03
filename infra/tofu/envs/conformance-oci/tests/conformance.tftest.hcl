# Tests of envs/conformance-oci (OPS-17 M2) on a mocked OCI provider: no
# tenancy. The workflow passes these variables; here they are fixtures.

mock_provider "oci" {
  mock_data "oci_core_services" {
    defaults = {
      services = [{ cidr_block = "all-iad-services-in-oracle-services-network", description = "All services", id = "ocid1.service.oc1.iad.all", name = "All IAD Services In Oracle Services Network" }]
    }
  }
  mock_data "oci_identity_regions" {
    defaults = {
      regions = [{ key = "IAD", name = "us-ashburn-1" }, { key = "PHX", name = "us-phoenix-1" }]
    }
  }
  mock_data "oci_objectstorage_namespace" {
    defaults = {
      namespace = "nexgiletenancy"
    }
  }
  mock_data "oci_kms_vaults" {
    defaults = {
      vaults = [{
        id                     = "ocid1.vault.oc1.iad.vvvv", display_name = "nexgile-confab12cd", compartment_id = "ocid1.compartment.oc1..aaaaaaaaconformance", vault_type = "VIRTUAL_PRIVATE", state = "ACTIVE",
        crypto_endpoint        = null, management_endpoint = null, defined_tags = {}, freeform_tags = {}, external_key_manager_metadata = [], external_key_manager_metadata_summary = [],
        is_primary             = true, is_vault_replicable = false, replica_details = [], restore_from_file = [], restore_from_object_store = [], restore_trigger = false,
        restored_from_vault_id = null, time_created = null, time_of_deletion = null,
      }]
    }
  }
  mock_data "oci_core_subnet" {
    defaults = {
      vcn_id     = "ocid1.vcn.oc1.iad.vcn"
      cidr_block = "10.40.0.0/20"
    }
  }
  mock_data "oci_psql_db_system_connection_detail" {
    defaults = {
      ca_certificate      = "mock CA certificate"
      primary_db_endpoint = [{ fqdn = "nexgile-confab12cd-postgres.postgresql.us-ashburn-1.oci.oraclecloud.com", ip_address = "10.40.0.10", port = 5432 }]
    }
  }
  mock_data "oci_containerengine_cluster_option" {
    defaults = {
      kubernetes_versions = ["v1.36.4", "v1.37.10", "v1.38.1"]
    }
  }
  mock_data "oci_containerengine_node_pool_option" {
    defaults = {
      sources = [{ image_id = "ocid1.image.oc1.iad.new", source_name = "Oracle-Linux-8.10-2026.11.20-0-OKE-1.37.10-912", source_type = "IMAGE" }]
    }
  }
  mock_data "oci_identity_availability_domains" {
    defaults = {
      availability_domains = [
        { compartment_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", id = "ad1", name = "Uocm:US-ASHBURN-AD-1" },
        { compartment_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", id = "ad2", name = "Uocm:US-ASHBURN-AD-2" },
      ]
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
            server: https://10.40.0.5:6443
            certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t
        users: []
        contexts: []
      EOT
    }
  }
  mock_resource "oci_kms_vault" {
    defaults = {
      management_endpoint = "https://aaaa-management.kms.us-ashburn-1.oraclecloud.com"
    }
  }
  mock_resource "oci_kms_key" {
    defaults = {
      id = "ocid1.key.oc1.iad.vaultaaaa.keybbbb"
    }
  }
  mock_resource "oci_core_public_ip" {
    defaults = {
      ip_address = "198.51.100.40"
    }
  }
  mock_resource "oci_vault_secret" {
    defaults = {
      id = "ocid1.vaultsecret.oc1.iad.ssss"
    }
  }
  mock_resource "oci_core_network_security_group" {
    defaults = {
      id = "ocid1.networksecuritygroup.oc1.iad.database"
    }
  }
  mock_resource "oci_containerengine_cluster" {
    defaults = {
      id = "ocid1.cluster.oc1.iad.cluster"
      endpoints = [{
        ipv6endpoint          = "", kubernetes = "", public_endpoint = "",
        private_endpoint      = "10.40.0.5:6443",
        vcn_hostname_endpoint = "cabcdefgh.private1.nxconfab12cd.oraclevcn.com:6443",
      }]
    }
  }
}

# The mock gives every instance the same id; the cluster and the database need
# two distinct private subnets, and platform-api's group is not the database's.
override_resource {
  target = module.network.oci_core_subnet.private[0]
  values = {
    id = "ocid1.subnet.oc1.iad.private1"
  }
}

override_resource {
  target = module.network.oci_core_subnet.private[1]
  values = {
    id = "ocid1.subnet.oc1.iad.private2"
  }
}

override_resource {
  target = oci_core_network_security_group.platform_api
  values = {
    id = "ocid1.networksecuritygroup.oc1.iad.platformapi"
  }
}

variables {
  run                = "ab12cd"
  expires_at         = "2026-12-04T09:00:00Z"
  oci                = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaaconformance", region = "us-ashburn-1" }
  admin_identities   = ["ocid1.group.oc1..aaaaaaaaconformance"]
  monthly_budget_usd = 300
  alert_recipients   = ["ops@example.invalid"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "every_name_is_the_run_s_own" {
  command = apply

  assert {
    condition     = output.env == "confab12cd" && module.cluster.cluster_id == "nexgile-confab12cd" && module.postgres.identifier == "nexgile-confab12cd-postgres"
    error_message = "env is conf<run>, and the run's cluster and database carry it."
  }
  assert {
    condition     = length(module.secrets.secret_paths) == 10 && output.platform_api_identity.dynamic_group == "nexgile-confab12cd-platform-api"
    error_message = "The run holds staging's ten secrets, and platform-api's stand-in group carries its env."
  }
}

run "every_resource_says_conformance_and_when_it_expires" {
  command = plan

  assert {
    condition = alltrue([for t in [module.kms.tags, module.network.tags, module.registry.tags, module.secrets.tags, module.postgres.tags, module.cluster.tags, module.budgets.tags] : (
      t["nexgile:env"] == "conformance" && t["nexgile:expires"] == "2026-12-04T09:00:00Z" && t["nexgile:owner"] == "platform"
    )])
    error_message = "Every module tags its resources nexgile:env = conformance and nexgile:expires, which the clean-up job reads."
  }
  assert {
    condition = alltrue([for t in [oci_identity_dynamic_group.platform_api.freeform_tags, oci_core_network_security_group.platform_api.freeform_tags] : (
      t["nexgile_env"] == "conformance" && t["nexgile_expires"] == "2026-12-04T09:00:00Z"
    )])
    error_message = "The stand-ins carry the same freeform tags as the modules' resources."
  }
}

run "the_stand_ins_cover_the_run_s_compartment_and_network" {
  command = apply

  assert {
    condition     = oci_identity_dynamic_group.platform_api.compartment_id == "ocid1.tenancy.oc1..aaaaaaaatenancy" && oci_identity_dynamic_group.platform_api.matching_rule == "ALL {instance.compartment.id = 'ocid1.compartment.oc1..aaaaaaaaconformance'}"
    error_message = "The dynamic group lives in the tenancy and holds the conformance compartment's instances."
  }
  assert {
    condition     = output.platform_api_identity.security_group == "ocid1.networksecuritygroup.oc1.iad.platformapi" && oci_core_network_security_group.platform_api.compartment_id == "ocid1.compartment.oc1..aaaaaaaaconformance"
    error_message = "platform-api's network security group is in the run's network, in the conformance compartment."
  }
  assert {
    condition     = !module.postgres.publicly_accessible && output.postgres.endpoint == "nexgile-confab12cd-postgres.postgresql.us-ashburn-1.oci.oraclecloud.com" && output.postgres.publicly_accessible == false
    error_message = "The run's database is private."
  }
}

run "another_cloud_is_refused" {
  command = plan
  variables {
    cloud = "aws"
  }
  expect_failures = [var.cloud]
}

run "a_run_that_is_not_lowercase_letters_and_digits_is_refused" {
  command = plan
  variables {
    run = "AB-12"
  }
  expect_failures = [var.run]
}

run "an_expiry_that_is_not_rfc_3339_utc_is_refused" {
  command = plan
  variables {
    expires_at = "2026-12-04 09:00"
  }
  expect_failures = [var.expires_at]
}
