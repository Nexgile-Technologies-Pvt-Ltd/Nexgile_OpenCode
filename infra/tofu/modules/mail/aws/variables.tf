# Contract of the mail module (CTL-10): what the cloud itself needs to send the
# product's email (sign-in codes, invitations, notifications) from a domain of
# the installation. Every provider implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging, production or ops, or conf<run> for an OPS-17 conformance run (conf and up to 6 lowercase letters and digits, so no name is longer than production's)."
  type        = string
  validation {
    condition     = contains(["staging", "production", "ops"], var.env) || can(regex("^conf[a-z0-9]{1,6}$", var.env)) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging, production or ops, or conf and up to 6 lowercase letters and digits (an OPS-17 conformance run), or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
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

variable "domain" {
  description = "Domain the email comes from: the zone's own name, or a name under it."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.domain)) && (var.domain == var.zone_name || endswith(var.domain, ".${var.zone_name}"))
    error_message = "domain must be a lowercase DNS name: zone_name, or a name under it."
  }
}

variable "zone_name" {
  description = "The DNS zone that holds the records (dns-tls's zone_name)."
  type        = string
}

variable "zone_id" {
  description = "The DNS zone's id (dns-tls's zone_id)."
  type        = string
}

variable "reports_to" {
  description = "Address that receives other mail providers' DMARC reports. Null: no reports."
  type        = string
  default     = null
  validation {
    condition     = var.reports_to == null || can(regex("^[^@\\s]+@[^@\\s]+$", coalesce(var.reports_to, "-")))
    error_message = "reports_to must be an email address."
  }
}

variable "dmarc_policy" {
  description = "What other mail providers do with email that only claims to come from the domain: none, quarantine or reject."
  type        = string
  default     = "quarantine"
  validation {
    condition     = contains(["none", "quarantine", "reject"], var.dmarc_policy)
    error_message = "dmarc_policy must be none, quarantine or reject."
  }
}

variable "data_location" {
  description = "Azure only: where the mail service keeps its data at rest (the other clouds keep it in the installation's region)."
  type        = string
  default     = "United States"
  validation {
    condition     = contains(["Africa", "Asia Pacific", "Australia", "Brazil", "Canada", "Europe", "France", "Germany", "India", "Japan", "Korea", "Norway", "Switzerland", "UAE", "UK", "United States"], var.data_location)
    error_message = "data_location must be one of Azure Communication Services' data locations, such as Europe or United States."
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
