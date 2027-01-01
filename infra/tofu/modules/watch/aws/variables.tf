# Contract of the watch module (CTL-10): what the cloud itself can see of one
# installation, told by email to the people who look after it. It needs no other
# service: the product's own metrics and alert rules (docs/runbooks) need a
# collector and somebody who reads them, which a customer may not have. Every
# provider implementation keeps this file byte for byte.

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

variable "alert_recipients" {
  description = "Email addresses that are told. Each person confirms once: the cloud sends a link first."
  type        = list(string)
  validation {
    condition     = length(var.alert_recipients) > 0 && length(distinct(var.alert_recipients)) == length(var.alert_recipients) && alltrue([for r in var.alert_recipients : can(regex("^[^@\\s]+@[^@\\s]+$", r))])
    error_message = "alert_recipients lists at least one email address, each once."
  }
}

variable "app_host" {
  description = "The name people open (app.<domain>). It is asked from outside whether it answers."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.app_host))
    error_message = "app_host must be a lowercase DNS name."
  }
}

variable "cdn_certificate_id" {
  description = "The certificate that the CDN shows for app_host (dns-tls's certificate_ids). On Azure it says which Front Door profile to watch; the other clouds do not need it."
  type        = string
}

variable "database_id" {
  description = "The database (postgres's identifier)."
  type        = string
}

variable "database_storage_gb" {
  description = "Size of the database's disk. Less than a tenth of it free is told."
  type        = number
  validation {
    condition     = var.database_storage_gb >= 20
    error_message = "database_storage_gb is at least 20."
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
