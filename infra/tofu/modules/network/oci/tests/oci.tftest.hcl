# Tests of the Oracle Cloud network folder (OPS-02 M2) on a mocked provider.

mock_provider "oci" {
  mock_data "oci_core_services" {
    defaults = {
      services = [{ id = "ocid1.service.oc1.iad.aaaa", name = "All IAD Services In Oracle Services Network", cidr_block = "all-iad-services-in-oracle-services-network", description = "All services" }]
    }
  }
  mock_resource "oci_core_public_ip" {
    defaults = {
      ip_address = "198.51.100.40"
    }
  }
}

variables {
  env   = "staging"
  cidr  = "10.20.0.0/16"
  zones = ["ad-1", "ad-2"]
  oci   = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "subnets_follow_the_contract_plan" {
  command = plan
  assert {
    condition     = oci_core_vcn.this.cidr_blocks == tolist(["10.20.0.0/16"]) && oci_core_vcn.this.compartment_id == "ocid1.compartment.oc1..aaaaaaaastaging"
    error_message = "One VCN with the contract's range, in the environment's compartment."
  }
  assert {
    condition     = [for s in oci_core_subnet.private : s.cidr_block] == ["10.20.0.0/20", "10.20.16.0/20"] && [for s in oci_core_subnet.runner : s.cidr_block] == ["10.20.96.0/22", "10.20.100.0/22"]
    error_message = "Private and runner subnets use the contract's blocks."
  }
  assert {
    condition     = alltrue([for s in concat(oci_core_subnet.private, oci_core_subnet.runner) : s.prohibit_public_ip_on_vnic && s.prohibit_internet_ingress])
    error_message = "Private and runner subnets take no public address."
  }
  assert {
    condition     = oci_core_vcn.this.freeform_tags["nexgile_env"] == "staging"
    error_message = "Tags are freeform tags with OCI-safe keys."
  }
}

run "egress_is_nat_and_the_rest_is_closed" {
  command = plan
  assert {
    condition     = oci_core_public_ip.nat.lifetime == "RESERVED" && length([for d in oci_core_route_table.private.route_rules[*].destination : d if d == "0.0.0.0/0"]) == 1
    error_message = "Private subnets leave through the NAT gateway's reserved address."
  }
  assert {
    condition     = length([for d in oci_core_route_table.private.route_rules[*].destination_type : d if d == "SERVICE_CIDR_BLOCK"]) == 1 && length(oci_core_route_table.runner.route_rules[*].destination) == 1
    error_message = "Private subnets reach Oracle services privately; runner subnets only reach the NAT."
  }
  assert {
    condition     = length(oci_core_security_list.closed.ingress_security_rules) == 0 && length(oci_core_security_list.closed.egress_security_rules) == 0
    error_message = "Every subnet's security list allows nothing."
  }
  assert {
    condition     = oci_core_default_security_list.closed.manage_default_resource_id == oci_core_vcn.this.default_security_list_id && length(oci_core_default_security_list.closed.ingress_security_rules) == 0 && length(oci_core_default_security_list.closed.egress_security_rules) == 0
    error_message = "The VCN's default security list is emptied, so it admits nothing either."
  }
}

run "the_compartment_is_required" {
  command = plan
  variables {
    oci = null
  }
  expect_failures = [oci_core_vcn.this]
}

run "outputs_come_from_the_resources" {
  command = apply
  assert {
    condition     = output.nat_egress_ips == ["198.51.100.40"] && length(output.runner_subnet_ids) == 2
    error_message = "nat_egress_ips is the NAT gateway's reserved address."
  }
}
