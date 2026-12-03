# Oracle Cloud implementation of the network module (OPS-02 M2): one VCN in the
# environment's compartment (var.oci), and per zone a private, a public and a
# runner subnet. OCI subnets are regional, so each spans every availability
# domain, and zones only name the subnets (many OCI regions have one
# availability domain). Private and runner subnets take no public address and
# leave through the VCN's NAT gateway, whose reserved public address is the one
# egress address; private subnets reach Oracle services (Object Storage, Vault,
# the registry) through a service gateway. Every subnet has an empty security
# list, so nothing is allowed until a module adds a network security group.

data "oci_core_services" "all" {
  filter {
    name   = "name"
    values = ["All .* Services In Oracle Services Network"]
    regex  = true
  }
}

locals {
  # Empty without var.oci, so the VCN's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
}

resource "oci_core_vcn" "this" {
  compartment_id = local.compartment
  cidr_blocks    = [var.cidr]
  display_name   = "nexgile-${var.env}"
  dns_label      = "nx${var.env}"
  freeform_tags  = local.freeform

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the environment's compartment and region)."
    }
  }
}

resource "oci_core_public_ip" "nat" {
  compartment_id = local.compartment
  lifetime       = "RESERVED"
  display_name   = "nexgile-${var.env}-nat"
  freeform_tags  = local.freeform
}

resource "oci_core_nat_gateway" "this" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = "nexgile-${var.env}-nat"
  public_ip_id   = oci_core_public_ip.nat.id
  freeform_tags  = local.freeform
}

resource "oci_core_internet_gateway" "this" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = "nexgile-${var.env}-internet"
  enabled        = true
  freeform_tags  = local.freeform
}

resource "oci_core_service_gateway" "this" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = "nexgile-${var.env}-services"
  freeform_tags  = local.freeform

  services {
    service_id = data.oci_core_services.all.services[0].id
  }
}

resource "oci_core_route_table" "private" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = "nexgile-${var.env}-private"
  freeform_tags  = local.freeform

  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_nat_gateway.this.id
  }

  route_rules {
    destination       = data.oci_core_services.all.services[0].cidr_block
    destination_type  = "SERVICE_CIDR_BLOCK"
    network_entity_id = oci_core_service_gateway.this.id
  }
}

resource "oci_core_route_table" "runner" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = "nexgile-${var.env}-runner"
  freeform_tags  = local.freeform

  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_nat_gateway.this.id
  }
}

resource "oci_core_route_table" "public" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = "nexgile-${var.env}-public"
  freeform_tags  = local.freeform

  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.this.id
  }
}

resource "oci_core_security_list" "closed" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = "nexgile-${var.env}-closed"
  freeform_tags  = local.freeform
}

# Every VCN comes with a default security list that admits SSH from anywhere.
# No subnet here uses it; taking over the list with no rules empties it, so a
# subnet created later without a list of its own is closed too.
resource "oci_core_default_security_list" "closed" {
  manage_default_resource_id = oci_core_vcn.this.default_security_list_id
  compartment_id             = local.compartment
  display_name               = "nexgile-${var.env}-default-closed"
  freeform_tags              = local.freeform
}

resource "oci_core_subnet" "private" {
  count                      = length(var.zones)
  compartment_id             = local.compartment
  vcn_id                     = oci_core_vcn.this.id
  cidr_block                 = local.private_subnet_cidrs[count.index]
  display_name               = "nexgile-${var.env}-private-${var.zones[count.index]}"
  prohibit_public_ip_on_vnic = true
  prohibit_internet_ingress  = true
  route_table_id             = oci_core_route_table.private.id
  security_list_ids          = [oci_core_security_list.closed.id]
  freeform_tags              = local.freeform
}

resource "oci_core_subnet" "public" {
  count                      = length(var.zones)
  compartment_id             = local.compartment
  vcn_id                     = oci_core_vcn.this.id
  cidr_block                 = local.public_subnet_cidrs[count.index]
  display_name               = "nexgile-${var.env}-public-${var.zones[count.index]}"
  prohibit_public_ip_on_vnic = false
  route_table_id             = oci_core_route_table.public.id
  security_list_ids          = [oci_core_security_list.closed.id]
  freeform_tags              = local.freeform
}

resource "oci_core_subnet" "runner" {
  count                      = length(var.zones)
  compartment_id             = local.compartment
  vcn_id                     = oci_core_vcn.this.id
  cidr_block                 = local.runner_subnet_cidrs[count.index]
  display_name               = "nexgile-${var.env}-runner-${var.zones[count.index]}"
  prohibit_public_ip_on_vnic = true
  prohibit_internet_ingress  = true
  route_table_id             = oci_core_route_table.runner.id
  security_list_ids          = [oci_core_security_list.closed.id]
  freeform_tags              = local.freeform
}

locals {
  outputs = {
    network_id         = oci_core_vcn.this.id
    private_subnet_ids = oci_core_subnet.private[*].id
    public_subnet_ids  = oci_core_subnet.public[*].id
    runner_subnet_ids  = oci_core_subnet.runner[*].id
    nat_egress_ips     = [oci_core_public_ip.nat.ip_address]
  }
}
