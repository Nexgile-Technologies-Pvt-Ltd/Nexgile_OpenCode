# Contract of the network module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging, production or ops, or conf<run> for an OPS-17 conformance run (conf and up to 6 lowercase letters and digits, so no name is longer than production's)."
  type        = string
  validation {
    condition     = contains(["staging", "production", "ops"], var.env) || can(regex("^conf[a-z0-9]{1,6}$", var.env)) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging, production or ops, or conf and up to 6 lowercase letters and digits (an OPS-17 conformance run), or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
  }
}

variable "cidr" {
  description = "Private IPv4 range of the network (RFC 1918), from /16 to /20."
  type        = string
  validation {
    condition = try(
      cidrnetmask(var.cidr) != "" &&
      can(regex("^(10\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|192\\.168\\.)", var.cidr)) &&
      tonumber(split("/", var.cidr)[1]) >= 16 &&
      tonumber(split("/", var.cidr)[1]) <= 20,
      false
    )
    error_message = "cidr must be a private (RFC 1918) IPv4 range from /16 to /20, for example 10.20.0.0/16."
  }
}

variable "zones" {
  description = "Availability zones, at least two and at most six; one private, one public and one runner subnet each."
  type        = list(string)
  validation {
    condition     = length(var.zones) >= 2 && length(var.zones) <= 6 && length(distinct(var.zones)) == length(var.zones)
    error_message = "zones must list two to six different availability zones."
  }
}

variable "nat_gateways" {
  description = "NAT gateways: per-zone (the default; a zone's subnets leave through their own zone, so losing a zone loses only its own egress) or one, which every zone's subnets share (one fixed egress address; staging while it is only for testing, Aryan 2026-12-15). Production keeps per-zone. OCI's NAT gateway is regional, one either way."
  type        = string
  default     = "per-zone"
  validation {
    condition     = contains(["per-zone", "one"], var.nat_gateways) && (var.env != "production" || var.nat_gateways == "per-zone")
    error_message = "nat_gateways must be per-zone or one, and production keeps per-zone."
  }
}

variable "tags" {
  description = "Tags for every resource. Must set nexgile:owner and nexgile:cost-center; the module sets nexgile:env and nexgile:service."
  type        = map(string)
  validation {
    condition     = contains(keys(var.tags), "nexgile:owner") && contains(keys(var.tags), "nexgile:cost-center")
    error_message = "tags must set nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  }
}

variable "oci" {
  description = "Oracle Cloud only: the tenancy, the environment's compartment and the region, which the OCI provider cannot tell a module (each environment has its own compartment, ADR 0002). Null on the other clouds, which ignore it."
  type = object({
    tenancy_id     = string
    compartment_id = string
    region         = string
  })
  default = null
  validation {
    condition = var.oci == null || try(
      can(regex("^ocid1\\.tenancy\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$", var.oci.tenancy_id)) &&
      can(regex("^ocid1\\.(compartment|tenancy)\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$", var.oci.compartment_id)) &&
      can(regex("^[a-z]+-[a-z]+-[0-9]+$", var.oci.region)),
      false
    )
    error_message = "oci must be null, or set tenancy_id to the tenancy's OCID, compartment_id to a compartment OCID (ocid1.compartment.oc1..<id>) and region to a region identifier (us-ashburn-1)."
  }
}
