# Contract of the registry module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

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

variable "repositories" {
  description = "Private container repositories, one per image."
  type        = list(string)
  default     = ["platform-api", "cloud-runner"]
  validation {
    condition = (
      length(var.repositories) >= 1 &&
      length(distinct(var.repositories)) == length(var.repositories) &&
      alltrue([for r in var.repositories : can(regex("^[a-z][a-z0-9-]{1,62}$", r))])
    )
    error_message = "repositories must be distinct lower-case names (letters, digits, hyphens)."
  }
}

variable "immutable_tags" {
  description = "A pushed tag can never be overwritten. Always on."
  type        = bool
  default     = true
  validation {
    condition     = var.immutable_tags
    error_message = "Tags must be immutable: pushing an existing tag again is refused."
  }
}

variable "scan_on_push" {
  description = "Scan every pushed image for known vulnerabilities. Always on."
  type        = bool
  default     = true
  validation {
    condition     = var.scan_on_push
    error_message = "Scan on push cannot be turned off."
  }
}

variable "kms_key_id" {
  description = "Key (the kms module's data key) that encrypts the images at rest."
  type        = string
  validation {
    condition     = length(trimspace(var.kms_key_id)) > 0
    error_message = "kms_key_id is required: images are encrypted with the environment's key."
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
